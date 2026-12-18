"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./control-center-v2.module.css";

type Props = {
  taskId: string;
  decisionTitle: string;
  csrfToken: string;
  project: string;
  expectedProjectId: string;
  expectedDecisionTitleHash: string;
  expectedProposalDigest: string;
  expectedRepositoryHash: string;
  expectedVersion: number;
  operationId: string;
  binding: string;
};

type Submission = { body: string; action: "approve" | "reject" };
type Outcome = { message: string; kind: "saved" | "conflict" | "uncertain" };

export function ApprovalForm(props: Props) {
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const submitted = useRef<Submission | null>(null);
  const busy = useRef(false);
  const resultMessage = useRef<HTMLParagraphElement>(null);
  const endpoint = `/api/approvals/${props.taskId}`;

  useEffect(() => {
    // The submitting button disappears. Leave focus alone if the owner has moved on.
    if (outcome && document.activeElement === document.body) resultMessage.current?.focus();
  }, [outcome]);

  async function send(intent: Submission) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000),
        headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
        body: intent.body,
      });
      const result = await response.json();
      const resolution = intent.action === "approve" ? "approved" : "rejected";
      if (response.ok && result.operationId === props.operationId && result.resolution === resolution) {
        setOutcome({ kind: "saved", message: `${props.decisionTitle} was ${resolution}.` });
      } else if (response.status === 409 && typeof result.error === "string") {
        setOutcome({ kind: "conflict", message: result.error });
      } else if ([400, 401, 403, 404].includes(response.status)) {
        setOutcome({ kind: "conflict", message: "Check owner access and refresh the workspace before reviewing again." });
      } else {
        throw new Error("Unconfirmed receipt");
      }
    } catch {
      setOutcome({ kind: "uncertain", message: "No confirmation received. Retry the same action or check your decisions." });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (submitted.current || !(button instanceof HTMLButtonElement)) return;
    const action = button.value;
    if (action !== "approve" && action !== "reject") return;
    const fields = new URLSearchParams();
    new FormData(event.currentTarget).forEach((value, name) => fields.append(name, String(value)));
    fields.set("action", action);
    submitted.current = { body: fields.toString(), action };
    void send(submitted.current);
  }

  if (outcome) {
    return (
      <div className={styles.approvalForm} aria-busy={pending}>
        <p ref={resultMessage} tabIndex={-1} role={outcome.kind === "saved" ? "status" : "alert"}>
          {outcome.message}
        </p>
        {outcome.kind === "uncertain" && (
          <button type="button" disabled={pending} onClick={() => {
            if (submitted.current) void send(submitted.current);
          }}>
            {pending ? "Waiting for Core…" : "Retry same action"}
          </button>
        )}
        <a href={`/?project=${props.project}#approvals`} onClick={event => {
          // A same-document fragment only scrolls. Read the inbox again.
          if (window.location.href.split("#")[0] === event.currentTarget.href.split("#")[0]) {
            event.preventDefault();
            window.location.reload();
          }
        }}>Refresh workspace</a>
      </div>
    );
  }

  return (
    <form action={endpoint} method="post" className={styles.approvalForm} onSubmit={submit}
      aria-labelledby={`approval-title-${props.taskId}`} aria-busy={pending}>
      <input type="hidden" name="csrfToken" value={props.csrfToken} />
      <input type="hidden" name="project" value={props.project} />
      <input type="hidden" name="expectedProjectId" value={props.expectedProjectId} />
      <input type="hidden" name="expectedDecisionTitleHash" value={props.expectedDecisionTitleHash} />
      <input type="hidden" name="expectedProposalDigest" value={props.expectedProposalDigest} />
      <input type="hidden" name="expectedRepositoryHash" value={props.expectedRepositoryHash} />
      <input type="hidden" name="expectedVersion" value={props.expectedVersion} />
      <input type="hidden" name="operationId" value={props.operationId} />
      <input type="hidden" name="binding" value={props.binding} />
      <label>
        Optional owner note
        <textarea name="note" rows={2} maxLength={500} disabled={pending} placeholder="Reason for your decision" />
      </label>
      <div>
        <button className={styles.rejectButton} type="submit" name="action" value="reject" disabled={pending}>
          Reject
        </button>
        <button className={styles.approveButton} type="submit" name="action" value="approve" disabled={pending}>
          Approve decision
        </button>
      </div>
      {pending && <p role="status">Waiting for Core…</p>}
    </form>
  );
}
