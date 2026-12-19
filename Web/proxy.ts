import { reviewEnabled, workbenchLayoutReviewEnabled, workbenchReadReviewEnabled, workbenchTaskReviewEnabled } from "./lib/ui-review-enabled";
import {workspaceEntryEnabled} from "./lib/workflow-entry";
import { ownerWorkbenchEnabled, ownerWorkbenchPath, ownerWorkbenchReadsEnabled, ownerWorkbenchReadsPath } from "./lib/workbench/owner-preview";
import { NextResponse,type NextRequest } from "next/server";
import { reviewCookieName } from "./lib/review-cookie";
import { TASK_ID } from "./lib/task-contract";

export function proxy(request:NextRequest) {
  if (request.nextUrl.pathname === "/") {
    const response = NextResponse.next();
    const id = request.nextUrl.searchParams.get("review");
    if (request.method === "GET" && id && TASK_ID.test(id)) {
      const name = reviewCookieName(id);
      if (request.cookies.has(name)) {
        // Expire only the matching proof, even after a worker miss or an expired session.
        // Set the outgoing header directly. Next merges response.cookies changes into
        // the incoming cookie store, which would erase the proof before page verification.
        const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
        response.headers.append("Set-Cookie", `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}`);
        response.headers.set("Cache-Control", "private, no-store");
      }
    }
    return response;
  }
  // Block fixture routes before streaming can turn a page-level notFound into a 200.
  if (request.nextUrl.pathname === ownerWorkbenchReadsPath) {
    if (!ownerWorkbenchReadsEnabled()) return new NextResponse("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new NextResponse("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    return NextResponse.next();
  }
  if (request.nextUrl.pathname === ownerWorkbenchPath) {
    return ownerWorkbenchEnabled() ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
  }
  if (request.nextUrl.pathname === "/review" || request.nextUrl.pathname.startsWith("/review/") || request.nextUrl.pathname.startsWith("/api/review/")) {
    const path = request.nextUrl.pathname;
    const host = request.headers.get("host");
    const taskPreview = path === "/api/review/workbench/tasks" || path.startsWith("/api/review/workbench/tasks/");
    const enabled = path === "/api/review/workbench/layout" ? workbenchLayoutReviewEnabled(host)
      : taskPreview ? workbenchTaskReviewEnabled(host)
      : path === "/review/workbench/read" ? workbenchReadReviewEnabled(host) : reviewEnabled(host);
    return enabled ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
  }
  const prototype=request.nextUrl.pathname.startsWith("/prototype/");
  const enabled=prototype?process.env.BOB_WORKFLOW_PROTOTYPE_ENABLED:process.env.BOB_GOVERNED_WORKFLOW_ENABLED;
  if (prototype?(enabled !== "true" || !!process.env.VERCEL):!workspaceEntryEnabled()) {
    return new NextResponse("Not found", { status: 404 });
  }
  return NextResponse.next();
}
export const config = { matcher: [
  { source: "/", has: [{ type: "query", key: "review" }] },
  "/workbench", "/workbench/reads", "/review/:path*", "/api/review/:path*", "/prototype/project-workflow/:path*","/work/:path*","/api/workflow/:path*",
] };
