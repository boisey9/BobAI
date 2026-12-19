import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { ownerAuthEnabled, ownerEmail, withOwnerAuth } from "./owner-auth";

const SESSION_COOKIE = "bob_control_session";
const SESSION_LIFETIME_SECONDS = 12 * 60 * 60;
const CSRF_PURPOSE = "bob-control-owner-action";

type SessionPayload = {
  sub: "owner";
  exp: number;
  nonce: string;
};

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Control Center configuration is missing ${name}.`);
  }
  return value;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function safeTextEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function sessionSecret(): string {
  const secret = requiredEnvironment(
    ownerAuthEnabled()
      ? "BOB_AUTH_SECRET"
      : "BOB_CONTROL_CENTER_SESSION_SECRET",
  );
  if (secret.length < 32) {
    throw new Error(
      "BOB_CONTROL_CENTER_SESSION_SECRET must be at least 32 characters.",
    );
  }
  return secret;
}

function sign(encodedPayload: string): string {
  return createHmac("sha256", sessionSecret())
    .update(encodedPayload, "utf8")
    .digest("base64url");
}

function csrfForSession(sessionToken: string): string {
  return createHmac("sha256", sessionSecret())
    .update(`${CSRF_PURPOSE}:${sessionToken}`, "utf8")
    .digest("base64url");
}

export function verifyOwnerPassword(candidate: string): boolean {
  const expected = requiredEnvironment("BOB_CONTROL_CENTER_OWNER_PASSWORD");
  return timingSafeEqual(digest(candidate), digest(expected));
}

export function createSessionToken(now = Date.now()): string {
  const payload: SessionPayload = {
    sub: "owner",
    exp: Math.floor(now / 1_000) + SESSION_LIFETIME_SECONDS,
    // Two legacy sign-ins in the same second must have distinct review bindings.
    nonce: randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `${encoded}.${sign(encoded)}`;
}

export function validateSessionToken(
  token: string | undefined,
  now = Date.now(),
): boolean {
  if (!token) return false;
  const [encodedPayload, providedSignature, ...extra] = token.split(".");
  if (!encodedPayload || !providedSignature || extra.length > 0) return false;

  const expectedSignature = sign(encodedPayload);
  if (!safeTextEqual(providedSignature, expectedSignature)) {
    return false;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<SessionPayload>;
    return (
      payload.sub === "owner" &&
      typeof payload.exp === "number" &&
      payload.exp > Math.floor(now / 1_000)
    );
  } catch {
    return false;
  }
}

const currentSessionToken = cache(async (): Promise<string | undefined> => {
  if (ownerAuthEnabled()) {
    // Read the session from PostgreSQL on every request so revocation is immediate.
    const requestHeaders = await headers();
    const result = await withOwnerAuth((auth) =>
      auth.api.getSession({ headers: requestHeaders }),
    );
    return result?.user.email.toLowerCase() === ownerEmail()
      ? result.session.token
      : undefined;
  }
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  return validateSessionToken(token) ? token : undefined;
});

export async function hasOwnerSession(): Promise<boolean> {
  return Boolean(await currentSessionToken());
}

export async function getOwnerCsrfToken(): Promise<string | null> {
  const token = await currentSessionToken();
  if (!token) return null;
  return csrfForSession(token as string);
}

export async function validateOwnerCsrfToken(
  candidate: string | undefined,
): Promise<boolean> {
  if (!candidate) return false;
  const token = await currentSessionToken();
  if (!token) return false;
  return safeTextEqual(candidate, csrfForSession(token as string));
}

/** A consistency binding for recovering one task intent, never an auth grant. */
export async function getOwnerTaskBinding(input: {
  projectKey: string;
  projectId: string;
  coreBaseURL: string;
  coreCredential: string;
}): Promise<string> {
  if (!(await hasOwnerSession())) throw new Error("Owner session required.");
  return createHmac("sha256", sessionSecret())
    .update(JSON.stringify(["bob-owner-task-recovery-v1",
      ownerAuthEnabled() ? ownerEmail() : "legacy-sole-owner",
      input.coreBaseURL, input.coreCredential, input.projectKey, input.projectId]), "utf8")
    .digest("base64url");
}

export function taskBindingMatches(candidate: string, expected: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(candidate) && safeTextEqual(candidate, expected);
}

/** Bind one project-creation intent to its owner and Core anchor, not an access grant. */
export async function getOwnerProjectBinding(input: {
  anchorId: string; coreBaseURL: string; coreCredential: string;
}): Promise<string> {
  if (!(await hasOwnerSession())) throw new Error("Owner session required.");
  return createHmac("sha256", sessionSecret())
    .update(JSON.stringify(["bob-owner-project-creation-v1",
      ownerAuthEnabled() ? ownerEmail() : "legacy-sole-owner",
      input.coreBaseURL, input.coreCredential, input.anchorId]), "utf8")
    .digest("base64url");
}

export function projectBindingMatches(candidate: string, expected: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(candidate) && safeTextEqual(candidate, expected);
}

export const ownerSessionCookie = {
  name: SESSION_COOKIE,
  maxAge: SESSION_LIFETIME_SECONDS,
  options: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge: SESSION_LIFETIME_SECONDS,
  },
};

export function reviewRepositoryHash(repository: string | null): string {
  return digest(JSON.stringify(repository)).toString("base64url");
}

// Consistency proof for one server-rendered decision form. Owner auth and CSRF still apply.
export async function ownerDecisionBinding(input: {
  coreBaseURL: string; coreCredential: string; project: string; expectedProjectId: string;
  taskId: string; expectedVersion: number; operationId: string; expectedDecisionTitleHash: string;
  expectedProposalDigest: string; expectedRepositoryHash: string;
}): Promise<string> {
  const token = await currentSessionToken();
  if (!token) throw new Error("Owner session required.");
  return sign(JSON.stringify([
    "bob-owner-decision-review-v3", token, input.coreBaseURL, input.coreCredential,
    input.project, input.expectedProjectId, input.taskId, input.expectedVersion, input.operationId,
    input.expectedDecisionTitleHash, input.expectedProposalDigest, input.expectedRepositoryHash,
  ]));
}

/** The browser receives only this proof. The short-lived record stays on the server. */
export async function ownerReviewFeedbackBinding(payload: string): Promise<string> {
  const token = await currentSessionToken();
  if (!token) throw new Error("Owner session required.");
  return sign(JSON.stringify([
    "bob-owner-review-feedback-v1", token, ownerAuthEnabled() ? ownerEmail() : "legacy-sole-owner",
    process.env.BOB_AUTH_BASE_URL, process.env.VERCEL_ENV, process.env.BOB_CORE_BASE_URL,
    requiredEnvironment("BOB_CORE_DEVICE_TOKEN"), payload,
  ]));
}

export function decisionBindingMatches(candidate: string, expected: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(candidate) && safeTextEqual(candidate, expected);
}

/** Owner-only review consistency proof; never an authorization credential. */
export async function signOwnerCheckpointReview(input: { payload: string; coreBaseURL: string; coreCredential: string }): Promise<string> {
  if (!(await hasOwnerSession())) throw new Error("Owner session required.");
  return createHmac("sha256", sessionSecret()).update(JSON.stringify([
    "bob-owner-checkpoint-import-v1", ownerAuthEnabled() ? ownerEmail() : "legacy-sole-owner",
    input.coreBaseURL, input.coreCredential, input.payload,
  ]), "utf8").digest("base64url");
}
