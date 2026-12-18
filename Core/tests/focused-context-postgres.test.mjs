import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NeonSharedContextStore } from "../src/context/neon-store.js";
import { readContextFocus } from "../src/context/focus.js";
import { SharedContextTaskAmbiguousError } from "../src/context/operations.js";
import { localQuery } from "./local-pg-fixture.mjs";

describe.skipIf(!process.env.BOB_LOCAL_PG_FIXTURE)("focused evidence in a disposable local database", () => {
  it("binds each lookup to the active project and owner in one read statement", async () => {
    const owner = randomUUID();
    const projectId = randomUUID();
    const other = randomUUID();
    const taskId = randomUUID();
    const reviewId = randomUUID();
    const decisionId = randomUUID();
    const title = "Owner's decision";
    const projectKey = "synthetic-focus";
    const target = { expectedProjectId: projectId, taskTitle: "check label", decisionTitle: title };

    await localQuery(`INSERT INTO public.bob_projects (id, owner_id, project_key, name)
      VALUES ($1, $2, $3, 'Synthetic'), ($4, $2, 'personal', 'Private')`,
      [projectId, owner, projectKey, other]);
    await localQuery(`INSERT INTO public.bob_tasks (id, owner_id, project_id, title, status, metadata)
      VALUES ($1, $2, $3, 'Check label', 'done', '{}'),
        ($4, $2, $3, 'Review', 'open', $5::jsonb),
        (gen_random_uuid(), $2, $3, 'Check label', 'cancelled', '{}'),
        (gen_random_uuid(), $2, $6, 'Check label', 'open', '{}'),
        (gen_random_uuid(), 'unrelated-owner', $3, 'Check label', 'open', '{}'),
        (gen_random_uuid(), $2, $6, 'Review', 'open', $5::jsonb)`, [
      taskId, owner, projectId, reviewId,
      JSON.stringify({ kind: "decision_review", decisionTitle: title, note: "private-marker" }), other,
    ]);
    await localQuery(`INSERT INTO public.bob_decisions (id, owner_id, project_id, title, decision, status)
      VALUES ($1, $2, $3, $4, 'Current', 'active'),
        (gen_random_uuid(), $2, $3, $4, 'Old', 'superseded'),
        (gen_random_uuid(), $2, $5, $4, 'Wrong project', 'active'),
        (gen_random_uuid(), 'unrelated-owner', $3, $4, 'Wrong owner', 'active')`,
      [decisionId, owner, projectId, title, other]);

    let queries = 0;
    const store = new NeonSharedContextStore("unused", async (strings, ...args) => {
      queries++;
      const text = strings.reduce((q, part, i) => q + (i ? "$" + i : "") + part, "");
      return (await localQuery(text, args)).rows;
    });
    const run = (focus = target) => readContextFocus(store, owner, projectKey, focus);
    const evidence = await run();
    expect(queries).toBe(1);
    expect(evidence.task.record).not.toHaveProperty("description");
    expect(evidence).toMatchObject({
      task: { status: "found", record: { id: taskId, status: "done", version: 1 } },
      decision: { status: "found", record: { id: decisionId, decision: "Current" } },
      review: { status: "found", record: { id: reviewId, version: 1, status: "pending_review" } },
    });
    expect(JSON.stringify(evidence)).not.toContain("private-marker");
    await localQuery("UPDATE public.bob_tasks SET status = 'in_progress' WHERE id = $1", [taskId]);
    expect((await run({ expectedProjectId: projectId, taskId, expectedVersion: 1 })).task)
      .toMatchObject({ status: "version_mismatch", record: { id: taskId, version: 2 } });
    await localQuery(`INSERT INTO public.bob_tasks (id, owner_id, project_id, title, status)
      VALUES (gen_random_uuid(), $1, $2, 'Check label', 'done')`, [owner, projectId]);
    expect((await run()).task).toMatchObject({ status: "ambiguous", record: null });
    expect((await run({ ...target, taskTitle: "nonexistent" })).task)
      .toMatchObject({ status: "absent", record: null });
    expect(await run({ ...target, expectedProjectId: other })).toBeNull();
    expect(await readContextFocus(store, owner, "personal", { ...target, expectedProjectId: other })).toBeNull();
    await localQuery("UPDATE public.bob_projects SET status = 'archived' WHERE id = $1", [projectId]);
    expect(await run()).toBeNull();
  });

  it("matches French titles with legacy whitespace in a C-locale cluster and refuses duplicates", async () => {
    const owner = randomUUID(), projectId = randomUUID(), taskId = randomUUID(), reviewId = randomUUID();
    const projectKey = "unicode-focus", title = "\tÉTAPE\u00a0", key = "e\u0301tape";
    const metadata = JSON.stringify({ kind: "decision_review", decisionTitle: title });
    await localQuery("INSERT INTO public.bob_projects (id, owner_id, project_key, name) VALUES ($1,$2,$3,'Demo')",
      [projectId, owner, projectKey]);
    await localQuery(`INSERT INTO public.bob_tasks (id, owner_id, project_id, title, metadata)
      VALUES ($1,$2,$3,$4,'{}'), ($5,$2,$3,'Review',$6::jsonb)`, [taskId, owner, projectId, title, reviewId, metadata]);
    await localQuery(`INSERT INTO public.bob_decisions (id, owner_id, project_id, title, decision)
      VALUES (gen_random_uuid(),$1,$2,$3,'Current')`, [owner, projectId, title]);
    const store = new NeonSharedContextStore("unused", async (strings, ...args) => {
      const text = strings.reduce((q, part, i) => q + (i ? "$" + i : "") + part, "");
      return (await localQuery(text, args)).rows;
    });
    const read = taskTitle => readContextFocus(store, owner, projectKey,
      { expectedProjectId: projectId, taskTitle, decisionTitle: key });
    expect(await read(key)).toMatchObject({
      task: { status: "found", record: { id: taskId, title } },
      review: { status: "found", record: { id: reviewId } },
      decision: { status: "found", record: { title } },
    });
    expect((await read("etape")).task.status).toBe("absent");
    expect((await store.findTaskByTitle(owner, projectId, key)).id).toBe(taskId);
    expect((await store.findPendingReviewByTitle(owner, projectId, key)).id).toBe(reviewId);
    await localQuery(`INSERT INTO public.bob_tasks (id, owner_id, project_id, title, metadata)
      VALUES (gen_random_uuid(),$1,$2,$3,'{}'), (gen_random_uuid(),$1,$2,'Other review',$4::jsonb)`,
      [owner, projectId, key, JSON.stringify({ kind: "decision_review", decisionTitle: key })]);
    expect(await read(key)).toMatchObject({
      task: { status: "ambiguous", record: null }, review: { status: "ambiguous", record: null },
    });
    await expect(store.findTaskByTitle(owner, projectId, key)).rejects.toBeInstanceOf(SharedContextTaskAmbiguousError);
    await expect(store.findPendingReviewByTitle(owner, projectId, key)).rejects.toBeInstanceOf(SharedContextTaskAmbiguousError);
  });
});
