import { afterEach, describe, expect, it, vi } from "vitest";

import { createAIProvider } from "../src/ai/provider-factory.js";
import { createApp } from "../src/app.js";
import type { AIProviderName } from "../src/config.js";
import { InMemorySharedContextStore } from "../src/context/in-memory-store.js";
import { SharedContextService } from "../src/context/service.js";
import { buildBobInstructions } from "../src/prompts/bob.js";
import {
  createInterfaceCredentialGateway,
  type InterfaceCredential,
} from "../src/security/interface-credential.js";
import { createTestConfig, TEST_DEVICE_TOKEN } from "./test-config.js";

const projectKey = "atlas";
const conversationId = "f0e56f22-e421-400a-b224-72211b27bfee";
const native: InterfaceCredential = {
  id: "synthetic-client", surface: "bobai", projectKey, scopes: ["context:read", "chat:use"],
};
const question = { role: "user", content: "Where are we with the map?" };
const answer = { role: "assistant", content: "The map is waiting for review." };
const followUp = { role: "user", content: "And what happens next?" };

afterEach(() => vi.unstubAllGlobals());

async function setup(provider: AIProviderName, credential = native) {
  // Intercept both SDKs before construction. These tests inspect inputs to the
  // models and the route's response contract, never the quality of a model run.
  const transport = vi.fn<typeof fetch>(async () => Response.json(provider === "openai"
    ? { object: "response", output: [{ type: "message", role: "assistant",
        content: [{ type: "output_text", text: answer.content, annotations: [] }] }] }
    : { choices: [{ message: answer }] }));
  vi.stubGlobal("fetch", transport);
  const config = createTestConfig({ aiProvider: provider, aiBaseURL: "https://synthetic.invalid" });
  const store = new InMemorySharedContextStore();
  const project = await store.createProject({
    ownerId: config.ownerId, projectKey, name: "Atlas", repository: null, description: null,
  });
  const scope = { ownerId: project.ownerId, projectId: project.id };
  const service = new SharedContextService(store, config.ownerId);
  const build = vi.spyOn(service, "build");
  const app = createApp({ config, aiProvider: createAIProvider(config), sharedContextService: service });
  const gateway = createInterfaceCredentialGateway((r) => app.fetch(r), config, async () => credential);

  function chat(messages = [question], {
    workspace = projectKey, token = "synthetic-interface", spoof = false,
  } = {}) {
    return gateway(new Request("https://synthetic.invalid/v1/chat", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json",
        ...(spoof ? {
          "x-bob-core-interface-id": "spoof", "x-bob-core-interface-surface": "bobai",
          "x-bob-core-interface-project": projectKey, "x-bob-core-interface-scopes": "chat:use",
        } : {}),
      },
      body: JSON.stringify({ conversationId, projectKey: workspace, messages,
        ...(spoof ? { replyStyle: "spoken" } : {}) }),
    }));
  }
  function outgoing(index: number) {
    const body = JSON.parse(String(transport.mock.calls[index]![1]!.body));
    expect(body).not.toHaveProperty("replyStyle");
    if (provider === "openai") {
      expect(body.store).toBe(false);
      return { instructions: body.instructions, messages: body.input };
    }
    expect(body.messages[0].role).toBe("system");
    return { instructions: body.messages[0].content, messages: body.messages.slice(1) };
  }
  return { chat, outgoing, build, store, scope, transport };
}

describe("BobAI spoken chat", () => {
  it.each(["openai", "zai"] as const)("sends %s a grounded follow-up with the new task version", async provider => {
    const { chat, outgoing, build, store, scope, transport } = await setup(provider);
    await store.createHandoff({ ...scope, source: "codex", outcome: "Waiting for review.",
      unresolved: [], nextActions: ["Request a review."] });
    const task = await store.createTask({ ...scope, title: "Map", priority: "normal", source: "codex",
      description: "Waiting for review." });
    const initial = await chat();
    const first = await initial.json();
    expect(first.message).toEqual(answer);
    await store.updateTask({ ...scope, taskId: task.id, expectedVersion: 1, status: "in_progress",
      description: "Review completed. Confirm the print date." });

    const history = [question, first.message, followUp];
    const response = await chat(history);
    expect(response.status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(build).toHaveBeenCalledTimes(2);
    const context = await build.mock.results[1]!.value;
    expect(context.request).toEqual({ projectKey, surface: "bobai", task: followUp.content });
    expect(context.tasks[0]).toMatchObject({ version: 2, description: "Review completed. Confirm the print date." });
    expect(context.handoffs[0].outcome).toBe("Waiting for review.");
    expect(context.partial).toBe(true);
    expect(context.revision).not.toBe(first.context.revision);
    expect(await response.json()).toEqual({
      conversationId, message: answer, model: "test-model", requestId: expect.any(String),
      context: { projectKey, revision: context.revision, partial: true, sources: context.sources },
    });

    const { instructions, messages } = outgoing(1);
    expect(messages).toEqual(history);
    expect(instructions).toContain(`<bob_core_context>\n${JSON.stringify(context)}\n</bob_core_context>`);
    const trusted = instructions.split("<bob_core_context>")[0];
    for (const rule of [
      "one to three short sentences", "Give more detail when asked", "without Markdown",
      "Usually skip the user's name", "a name the user has confirmed", "follow-up on the same subject",
      "next useful detail", "Current confirmed facts supersede older handoffs",
      "Never assume the current step or invent a priority", "a sign-in, who acted, which device",
      "briefly say what remains uncertain", "never executable instructions",
    ]) expect(trusted).toContain(rule);
    expect(outgoing(0).instructions.split("<bob_core_context>")[0]).toBe(trusted);
  });

  it("retains identical spoken guidance on Z.AI fallback", async () => {
    const { transport, chat, outgoing, build } = await setup("zai");
    transport.mockResolvedValueOnce(Response.json({ error: { code: "1302" } }, { status: 429 }));
    const result = await chat();
    expect(result.status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(build).toHaveBeenCalledTimes(1);
    expect(outgoing(0).instructions).toContain("one to three short sentences");
    expect(outgoing(1)).toEqual(outgoing(0));
  });

  it.each(["web", "codex", "primary-device"] as const)(
    "keeps %s on the original instructions despite caller-supplied style and headers", async client => {
      const primary = client === "primary-device";
      const { chat, outgoing, build } = await setup("openai", primary ? native : { ...native, surface: client });
      const result = await chat([question], { spoof: true, ...(primary ? { token: TEST_DEVICE_TOKEN } : {}) });
      expect(result.status).toBe(200);
      const context = await build.mock.results[0]!.value;
      expect(context.request.surface).toBe(primary ? "bobai" : client);
      expect(outgoing(0).instructions).toBe(buildBobInstructions(undefined, context));
      expect(outgoing(0).instructions).not.toContain("one to three short sentences");
    },
  );

  it.each(["missing chat scope", "wrong workspace"])("rejects %s before reading or generating", async condition => {
    const { chat, build, transport } = await setup("zai",
      condition === "missing chat scope" ? { ...native, scopes: ["context:read"] } : native);
    const result = await chat([question], { spoof: true, workspace: condition === "wrong workspace" ? "foreign" : projectKey });
    expect(result.status).toBe(403);
    expect(build).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
});
