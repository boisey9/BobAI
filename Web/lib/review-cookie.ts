import { TASK_ID } from "./task-contract";

/** Shared by the native review handler, dashboard and narrowly matched response cleanup. */
export function reviewCookieName(id: string) {
  if (!TASK_ID.test(id)) throw new Error("Invalid review result identifier.");
  return `bob_review_${id}`;
}
