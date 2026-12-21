import { mountContinuityRoutes } from "./context/routes.js";
import { readiness, type Check } from "./operations/readiness.js";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";

import { classifyProviderError } from "./ai/provider-error.js";
import type { AIProvider } from "./ai/provider.js";
import type { BobCoreConfig } from "./config.js";
import {
  chatRequestSchema,
  contextRequestSchema,
  memoryCreateRequestSchema,
  memoryIdSchema,
  type ChatResponse,
  type ErrorResponse,
} from "./contracts.js";
import {
  OWNER_WORKBENCH_TASK_PAGE_SIZE,
  SharedContextProjectNotFoundError,
  SharedContextTaskCursorError,
  type SharedContextService,
} from "./context/service.js";
import { MemoryPolicyError } from "./memory/policy.js";
import type { MemoryService } from "./memory/service.js";
import type { MemoryItem } from "./memory/types.js";
import {
  BOB_INTERFACE_PROJECT_HEADER,
  BOB_INTERFACE_ID_HEADER,
  BOB_INTERFACE_SCOPES_HEADER,
  BOB_INTERFACE_SURFACE_HEADER,
  OWNER_WORKBENCH_CONTEXT_PATH,
  OWNER_WORKBENCH_TASKS_PATH,
} from "./security/interface-credential.js";
import type { SharedContextPackage, ContextSurface } from "./context/types.js";
import { tokenMatches } from "./security/token.js";

const SERVICE_VERSION = "0.2.0";
const WORKBENCH_PROJECT_KEY = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const workbenchTaskCursor = z.uuid();

type Variables = {
  requestId: string;
};

type AppDependencies = {
  governedRouter?: Hono|undefined;
  config: BobCoreConfig;
  aiProvider: AIProvider;
  memoryService?: MemoryService | undefined;
  sharedContextService?: SharedContextService | undefined;
};

function parseLimit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }

  return Math.min(parsed, 50);
}

function publicMemory(item: MemoryItem) {
  return {
    id: item.id,
    scope: item.scope,
    subject: item.subject,
    content: item.content,
    source: item.source,
    sensitivity: item.sensitivity,
    metadata: item.metadata,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

export function createApp({
  governedRouter,
  config,
  aiProvider,
  memoryService,
  sharedContextService,
}: AppDependencies) {
  const app = new Hono<{ Variables: Variables }>();
  let providerCheck: Check = {
    status: "not_checked",
    checkedAt: null,
    detail: "Provider observations apply to this process only.",
  };

  app.use("*", secureHeaders());

  app.use("*", async (context, next) => {
    const incomingRequestId = context.req.header("x-request-id");
    const requestId =
      incomingRequestId && incomingRequestId.length <= 100
        ? incomingRequestId
        : crypto.randomUUID();
    const startedAt = Date.now();

    context.set("requestId", requestId);
    context.header("x-request-id", requestId);
    context.header("cache-control", "no-store");

    await next();

    if (config.nodeEnvironment !== "test") {
      console.info(
        JSON.stringify({
          event: "request.completed",
          requestId,
          method: context.req.method,
          path: context.req.path,
          status: context.res.status,
          durationMs: Date.now() - startedAt,
        }),
      );
    }
  });

  app.get("/", (context) =>
    context.json({
      service: "Bob Core",
      version: SERVICE_VERSION,
      endpoints: [
        "/health",
        "/v1/status",
        "/v1/context",
        "/v1/chat",
        "/v1/memories",
      ],
    }),
  );

  app.get("/health", (context) =>
    context.json({
      status: "ok",
      service: "bob-core",
      version: SERVICE_VERSION,
      environment: config.nodeEnvironment,
    }),
  );

  if(governedRouter)app.route("/v1/governed",governedRouter);

  app.use("/v1/workbench/*", async (context, next) => {
    context.header("cache-control", "private, no-store");
    if (!config.ownerWorkbenchReadsEnabled || !config.ownerWorkbenchProject)
      return context.json({ error: { code: "not_found", requestId: context.get("requestId") } }, 404);
    // Hono routes HEAD through its GET handler. Use the raw request method.
    if (context.req.raw.method !== "GET") {
      context.header("allow", "GET");
      return context.json({ error: { code: "method_not_allowed", requestId: context.get("requestId") } }, 405);
    }
    await next();
  });

  app.use("/v1/*", async (context, next) => {
    const requestId = context.get("requestId");
    const authorization = context.req.header("authorization");

    if (!authorization) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "authentication_required",
            message: "A Bob Core device token is required.",
            requestId,
          },
        },
        401,
      );
    }

    const [scheme, providedToken, ...extraParts] = authorization
      .trim()
      .split(/\s+/);

    if (
      scheme?.toLowerCase() !== "bearer" ||
      !providedToken ||
      extraParts.length > 0
    ) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "invalid_authorization_header",
            message: "The Authorization header is invalid.",
            requestId,
          },
        },
        401,
      );
    }

    if (!(await tokenMatches(providedToken, config.deviceToken))) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "invalid_device_token",
            message: "The Bob Core device token is invalid.",
            requestId,
          },
        },
        401,
      );
    }

    await next();
  });

  app.use("/v1/workbench/*", async (context, next) => {
    const scopes = new Set((context.req.header(BOB_INTERFACE_SCOPES_HEADER) ?? "").split(","));
    if (!context.req.header(BOB_INTERFACE_ID_HEADER)?.trim() ||
      context.req.header(BOB_INTERFACE_SURFACE_HEADER) !== "web" ||
      context.req.header(BOB_INTERFACE_PROJECT_HEADER) !== undefined ||
      !scopes.has("control-center:owner") || !scopes.has("context:read")) {
      return context.json({ error: { code: "owner_access_required", requestId: context.get("requestId") } }, 403);
    }
    await next();
  });

  app.get("/v1/status", async (context) => {
    const state = await readiness(
      config.databaseURL,
      sharedContextService,
      context.req.header(BOB_INTERFACE_PROJECT_HEADER) ?? "personal",
      providerCheck,
      { enabled: config.backupMonitoringEnabled, ownerId: config.ownerId },
    );
    return context.json({
      ...state,
      service: "bob-core",
      version: SERVICE_VERSION,
      provider: config.aiProvider,
      model: config.aiModel,
      memory: {
        enabled: memoryService !== undefined,
        storage: memoryService ? "neon" : "disabled",
        capture: "explicit-only",
        retrieval: memoryService ? "automatic" : "disabled",
      },
      sharedContext: {
        enabled: sharedContextService !== undefined,
        version: "0.2",
        storage: sharedContextService ? "neon" : "disabled",
      },
      requestId: context.get("requestId"),
    });
  });

  app.get(OWNER_WORKBENCH_CONTEXT_PATH, async (context) => {
    const requestId = context.get("requestId");
    const query = new URL(context.req.url).searchParams;
    const project = query.get("project");
    if (query.size !== 2 || project === null || !WORKBENCH_PROJECT_KEY.test(project) ||
      query.get("surface") !== "web") {
      return context.json({ error: { code: "invalid_workbench_context_request", requestId } }, 400);
    }
    const binding = config.ownerWorkbenchProject;
    if (!binding || project !== binding.projectKey)
      return context.json({ error: { code: "shared_context_project_not_found", requestId } }, 404);

    if (!sharedContextService)
      return context.json({ error: { code: "shared_context_not_configured", requestId } }, 503);
    try {
      return context.json({ context: await sharedContextService.summarizeForWorkbench(binding), requestId });
    } catch (error) {
      if (error instanceof SharedContextProjectNotFoundError)
        return context.json({ error: { code: "shared_context_project_not_found", requestId } }, 404);
      return context.json({ error: { code: "workbench_context_unavailable", requestId } }, 503);
    }
  });

  app.get(OWNER_WORKBENCH_TASKS_PATH, async (context) => {
    const requestId = context.get("requestId");
    const query = new URL(context.req.url).searchParams;
    const project = query.get("project");
    const cursor = query.get("cursor") ?? undefined;
    if (query.size !== (cursor === undefined ? 2 : 3) || project === null ||
      !WORKBENCH_PROJECT_KEY.test(project) || query.get("limit") !== String(OWNER_WORKBENCH_TASK_PAGE_SIZE) ||
      (cursor !== undefined && !workbenchTaskCursor.safeParse(cursor).success)) {
      return context.json({ error: { code: "invalid_workbench_tasks_request", requestId } }, 400);
    }
    const binding = config.ownerWorkbenchProject;
    if (!binding || project !== binding.projectKey)
      return context.json({ error: { code: "shared_context_project_not_found", requestId } }, 404);

    if (!sharedContextService)
      return context.json({ error: { code: "shared_context_not_configured", requestId } }, 503);
    try {
      return context.json(await sharedContextService.listTasksForWorkbench(binding, cursor));
    } catch (error) {
      if (error instanceof SharedContextProjectNotFoundError)
        return context.json({ error: { code: "shared_context_project_not_found", requestId } }, 404);
      if (error instanceof SharedContextTaskCursorError)
        return context.json({ error: { code: "invalid_cursor", requestId } }, 400);
      return context.json({ error: { code: "workbench_tasks_unavailable", requestId } }, 503);
    }
  });

  app.get("/v1/context", async (context) => {
    const requestId = context.get("requestId");

    if (!sharedContextService) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "shared_context_not_configured",
            message: "Bob Core shared context is not configured yet.",
            requestId,
          },
        },
        503,
      );
    }

    const parsed = contextRequestSchema.safeParse({
      project: context.req.query("project"),
      task: context.req.query("task"),
      surface: context.req.query("surface") ?? "other",
    });

    if (!parsed.success) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "invalid_context_request",
            message: "The shared-context request failed validation.",
            requestId,
            details: parsed.error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        400,
      );
    }

    try {
      const sharedContext = await sharedContextService.build({
        projectKey: parsed.data.project,
        surface: parsed.data.surface,
        ...(parsed.data.task ? { task: parsed.data.task } : {}),
      });

      return context.json({
        context: sharedContext,
        requestId,
      });
    } catch (error) {
      if (error instanceof SharedContextProjectNotFoundError) {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "shared_context_project_not_found",
              message: "That project is not registered in Bob Core yet.",
              requestId,
            },
          },
          404,
        );
      }

      if (config.nodeEnvironment !== "test") {
        console.error(
          JSON.stringify({
            event: "shared_context.request_failed",
            requestId,
            operation: "build",
            errorName: errorName(error),
          }),
        );
      }

      return context.json<ErrorResponse>(
        {
          error: {
            code: "shared_context_unavailable",
            message:
              "Bob Core could not assemble shared context. Try again shortly.",
            requestId,
          },
        },
        503,
      );
    }
  });

  app.get("/v1/memories", async (context) => {
    const requestId = context.get("requestId");

    if (!memoryService) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "memory_not_configured",
            message: "Bob Core memory is not configured yet.",
            requestId,
          },
        },
        503,
      );
    }

    const query = context.req.query("q")?.trim();
    const limit = parseLimit(context.req.query("limit"), 20);

    try {
      const memories = query
        ? await memoryService.search(query, limit)
        : await memoryService.list(limit);

      return context.json({
        memories: memories.map(publicMemory),
        requestId,
      });
    } catch (error) {
      if (config.nodeEnvironment !== "test") {
        console.error(
          JSON.stringify({
            event: "memory.request_failed",
            requestId,
            operation: "list",
            errorName: errorName(error),
          }),
        );
      }

      return context.json<ErrorResponse>(
        {
          error: {
            code: "memory_unavailable",
            message: "Bob Core could not read memory. Try again shortly.",
            requestId,
          },
        },
        503,
      );
    }
  });

  app.post(
    "/v1/memories",
    bodyLimit({
      maxSize: 8 * 1_024,
      onError: (context) =>
        context.json<ErrorResponse>(
          {
            error: {
              code: "payload_too_large",
              message: "The memory request is too large.",
              requestId: context.get("requestId"),
            },
          },
          413,
        ),
    }),
    async (context) => {
      const requestId = context.get("requestId");

      if (!memoryService) {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "memory_not_configured",
              message: "Bob Core memory is not configured yet.",
              requestId,
            },
          },
          503,
        );
      }

      let body: unknown;

      try {
        body = await context.req.json();
      } catch {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "invalid_json",
              message: "The request body must be valid JSON.",
              requestId,
            },
          },
          400,
        );
      }

      const parsed = memoryCreateRequestSchema.safeParse(body);

      if (!parsed.success) {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "invalid_request",
              message: "The memory request failed validation.",
              requestId,
              details: parsed.error.issues.map((issue) => ({
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          },
          400,
        );
      }

      try {
        const metadata: Record<string, unknown> = {};

        if (parsed.data.projectKey) {
          metadata.projectKey = parsed.data.projectKey;
        }

        if (parsed.data.tags) {
          metadata.tags = parsed.data.tags;
        }

        const result = await memoryService.remember(parsed.data.content, {
          source: "api_explicit",
          requestId,
          metadata,
          ...(parsed.data.scope ? { scope: parsed.data.scope } : {}),
          ...(parsed.data.subject !== undefined
            ? { subject: parsed.data.subject }
            : {}),
          ...(parsed.data.sensitivity
            ? { sensitivity: parsed.data.sensitivity }
            : {}),
        });
        const response = {
          memory: publicMemory(result.item),
          created: result.created,
          requestId,
        };

        return result.created
          ? context.json(response, 201)
          : context.json(response, 200);
      } catch (error) {
        if (error instanceof MemoryPolicyError) {
          return context.json<ErrorResponse>(
            {
              error: {
                code: "memory_policy_rejected",
                message: error.message,
                requestId,
              },
            },
            400,
          );
        }

        if (config.nodeEnvironment !== "test") {
          console.error(
            JSON.stringify({
              event: "memory.request_failed",
              requestId,
              operation: "create",
              errorName: errorName(error),
            }),
          );
        }

        return context.json<ErrorResponse>(
          {
            error: {
              code: "memory_unavailable",
              message: "Bob Core could not save memory. Try again shortly.",
              requestId,
            },
          },
          503,
        );
      }
    },
  );

  app.delete("/v1/memories/:memoryId", async (context) => {
    const requestId = context.get("requestId");

    if (!memoryService) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "memory_not_configured",
            message: "Bob Core memory is not configured yet.",
            requestId,
          },
        },
        503,
      );
    }

    const parsedId = memoryIdSchema.safeParse(context.req.param("memoryId"));

    if (!parsedId.success) {
      return context.json<ErrorResponse>(
        {
          error: {
            code: "invalid_memory_id",
            message: "The memory identifier is invalid.",
            requestId,
          },
        },
        400,
      );
    }

    try {
      const forgotten = await memoryService.forgetById(
        parsedId.data,
        requestId,
      );

      if (!forgotten) {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "memory_not_found",
              message: "That memory does not exist or was already removed.",
              requestId,
            },
          },
          404,
        );
      }

      return context.json({
        forgotten: publicMemory(forgotten),
        requestId,
      });
    } catch (error) {
      if (config.nodeEnvironment !== "test") {
        console.error(
          JSON.stringify({
            event: "memory.request_failed",
            requestId,
            operation: "forget",
            errorName: errorName(error),
          }),
        );
      }

      return context.json<ErrorResponse>(
        {
          error: {
            code: "memory_unavailable",
            message: "Bob Core could not remove memory. Try again shortly.",
            requestId,
          },
        },
        503,
      );
    }
  });

  app.post(
    "/v1/chat",
    bodyLimit({
      maxSize: 32 * 1_024,
      onError: (context) =>
        context.json<ErrorResponse>(
          {
            error: {
              code: "payload_too_large",
              message: "The chat request is too large.",
              requestId: context.get("requestId"),
            },
          },
          413,
        ),
    }),
    async (context) => {
      const requestId = context.get("requestId");
      let body: unknown;

      try {
        body = await context.req.json();
      } catch {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "invalid_json",
              message: "The request body must be valid JSON.",
              requestId,
            },
          },
          400,
        );
      }

      const parsed = chatRequestSchema.safeParse(body);

      if (!parsed.success) {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "invalid_request",
              message: "The chat request failed validation.",
              requestId,
              details: parsed.error.issues.map((issue) => ({
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          },
          400,
        );
      }

      const boundProject = context.req.header(BOB_INTERFACE_PROJECT_HEADER);
      if (
        boundProject &&
        parsed.data.projectKey &&
        parsed.data.projectKey !== boundProject
      ) {
        return context.json(
          {
            error: {
              code: "interface_scope_forbidden",
              message: "This credential is bound to a different workspace.",
              requestId,
            },
          },
          403,
        );
      }
      const projectKey = boundProject ?? parsed.data.projectKey ?? "personal";
      const interfaceId = context.req.header(BOB_INTERFACE_ID_HEADER);
      const surface = context.req.header(BOB_INTERFACE_SURFACE_HEADER) as
        ContextSurface | undefined;
      if (parsed.data.projectKey && !sharedContextService) {
        return context.json(
          {
            error: {
              code: "shared_context_unavailable",
              message: "Workspace context is unavailable.",
              requestId,
            },
          },
          503,
        );
      }
      const conversationId = parsed.data.conversationId ?? crypto.randomUUID();
      const latestUserMessage = parsed.data.messages.at(-1)?.content ?? "";
      const memoryCommand = memoryService?.parseCommand(latestUserMessage);

      if (interfaceId && memoryCommand && memoryCommand.type !== "recall") {
        return context.json(
          {
            error: {
              code: "memory_review_required",
              message: "Review memory changes in the owner Control Center.",
              requestId,
            },
          },
          403,
        );
      }
      if (memoryService && memoryCommand) {
        try {
          if (sharedContextService)
            await sharedContextService.requireProject(projectKey);
          const handled = await memoryService.handleCommand(
            memoryCommand,
            requestId,
            projectKey,
          );
          const response: ChatResponse = {
            conversationId,
            message: {
              role: "assistant",
              content: handled.reply,
            },
            model: "bob-memory-v0.1",
            requestId,
          };

          return context.json(response);
        } catch (error) {
          if (config.nodeEnvironment !== "test") {
            console.error(
              JSON.stringify({
                event: "memory.request_failed",
                requestId,
                operation: memoryCommand.type,
                errorName: errorName(error),
              }),
            );
          }

          return context.json<ErrorResponse>(
            {
              error: {
                code: "memory_unavailable",
                message:
                  "Bob Core could not complete that memory request. Try again shortly.",
                requestId,
              },
            },
            503,
          );
        }
      }

      if (
        !memoryService &&
        /\b(?:remember|forget|memories)\b/i.test(latestUserMessage)
      ) {
        return context.json<ErrorResponse>(
          {
            error: {
              code: "memory_not_configured",
              message: "Bob Core memory is not configured yet.",
              requestId,
            },
          },
          503,
        );
      }

      let memoryContext: string | undefined;
      let sharedContext: SharedContextPackage | undefined;
      if (sharedContextService) {
        try {
          sharedContext = await sharedContextService.build({
            projectKey,
            task: latestUserMessage.slice(0, 1_000),
            surface: surface ?? "bobai",
          });
        } catch (error) {
          return context.json(
            {
              error: {
                code:
                  error instanceof SharedContextProjectNotFoundError
                    ? "shared_context_project_not_found"
                    : "shared_context_unavailable",
                message:
                  "Bob could not retrieve the selected workspace. Saved tasks remain available through task management.",
                requestId,
              },
            },
            error instanceof SharedContextProjectNotFoundError ? 404 : 503,
          );
        }
      } else if (memoryService) {
        try {
          memoryContext = await memoryService.buildContext(latestUserMessage);
        } catch {
          return context.json(
            {
              error: {
                code: "memory_unavailable",
                message: "Approved memory could not be retrieved.",
                requestId,
              },
            },
            503,
          );
        }
      }

      try {
        const signal = AbortSignal.any([
          context.req.raw.signal,
          AbortSignal.timeout(35_000),
        ]);
        // Only gateway-bound BobAI chat opts in. Legacy device requests also
        // default to "bobai" in the context package, without an interface binding.
        const spokenReply = interfaceId && boundProject && surface === "bobai" &&
          context.req.header(BOB_INTERFACE_SCOPES_HEADER)?.split(",").includes("chat:use");
        const generated = sharedContext
          ? await aiProvider.generate(parsed.data.messages, {
              sharedContext,
              ...(spokenReply ? { replyStyle: "spoken" } : {}),
              signal,
            })
          : memoryContext
            ? await aiProvider.generate(parsed.data.messages, {
                memoryContext,
                signal,
              })
            : await aiProvider.generate(parsed.data.messages, { signal });
        providerCheck = {
          status: "available",
          checkedAt: new Date().toISOString(),
          detail: "Last generation in this process succeeded.",
        };
        const response: ChatResponse = {
          conversationId,
          message: {
            role: "assistant",
            content: generated.text,
          },
          model: generated.model,
          ...(sharedContext
            ? {
                context: {
                  projectKey,
                  revision: sharedContext.revision,
                  partial: sharedContext.partial,
                  sources: sharedContext.sources,
                },
              }
            : {}),
          requestId,
        };

        return context.json(response);
      } catch (error) {
        const providerFailure = classifyProviderError(error, config.aiProvider);
        providerCheck = {
          status: "unavailable",
          checkedAt: new Date().toISOString(),
          detail: providerFailure.publicCode,
        };

        if (config.nodeEnvironment !== "test") {
          console.error(
            JSON.stringify({
              event: "ai.request_failed",
              requestId,
              provider: config.aiProvider,
              model: config.aiModel,
              errorName: providerFailure.errorName,
              providerStatus: providerFailure.status,
              providerCode: providerFailure.providerCode,
              providerRequestId: providerFailure.providerRequestId,
            }),
          );
        }

        return context.json<ErrorResponse>(
          {
            error: {
              code: providerFailure.publicCode,
              message: providerFailure.publicMessage,
              requestId,
            },
          },
          providerFailure.httpStatus,
        );
      }
    },
  );

  mountContinuityRoutes(app, sharedContextService);

  app.notFound((context) =>
    context.json<ErrorResponse>(
      {
        error: {
          code: "not_found",
          message: "The requested Bob Core endpoint does not exist.",
          requestId: context.get("requestId"),
        },
      },
      404,
    ),
  );

  app.onError((error, context) => {
    const requestId = context.get("requestId") ?? crypto.randomUUID();

    if (config.nodeEnvironment !== "test") {
      console.error(
        JSON.stringify({
          event: "request.unhandled_error",
          requestId,
          errorName: error.name,
        }),
      );
    }

    return context.json<ErrorResponse>(
      {
        error: {
          code: "internal_error",
          message: "Bob Core encountered an unexpected error.",
          requestId,
        },
      },
      500,
    );
  });

  return app;
}
