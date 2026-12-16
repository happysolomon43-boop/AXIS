import Fastify, {
  LogController,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import type { Pool } from "pg";
import { identifyRequest, registerIdentity } from "./auth.js";
import { registerCorpusRoutes } from "./corpus/routes.js";
import { registerDraftRoutes } from "./drafts/routes.js";
import { AppError } from "./errors.js";
import { failureFields } from "./logging.js";
import { readClientOrigins } from "./http/clientOrigins.js";
import { applyCors, registerCors } from "./http/cors.js";
import { registerPullBackRoutes } from "./pullback/routes.js";
import { registerSnapshotLabelRoutes } from "./named-cuts/label-routes.js";
import { registerSnapshotCaptureRoutes } from "./named-cuts/capture-routes.js";
import { registerNamedCutRoutes } from "./named-cuts/routes.js";
import { registerScrapRoutes } from "./scraps/routes.js";
import { registerSeriesRoutes } from "./series/routes.js";
import { registerVersionRoutes } from "./versions/routes.js";

export type Deps = { pool: Pool };

function sendError(reply: FastifyReply, { status, code, message, details }: AppError) {
  return reply.code(status).send({ error: { code, message, details } });
}

function handleError(error: FastifyError | AppError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof AppError) return sendError(reply, error);

  if (error.validation !== undefined) {
    const errors = error.validation.map(({ instancePath, message }) => ({
      path: instancePath,
      message: message ?? "",
    }));
    return sendError(reply, new AppError(400, "validation_failed", "Request validation failed", { errors }));
  }
  if (error.statusCode === 413) {
    return sendError(reply, new AppError(413, "payload_too_large", "Request body too large"));
  }
  if (error.statusCode === 415) {
    return sendError(reply, new AppError(415, "unsupported_media_type", "Content-Type must be application/json"));
  }
  if (error.statusCode === 400) {
    return sendError(reply, new AppError(400, "validation_failed", "Request could not be parsed"));
  }

  request.log.error({ ...failureFields("request_failed", error), statusCode: 500, route: request.routeOptions.url });
  return sendError(reply, new AppError(500, "internal", "Internal error"));
}

// This API serves authenticated resources, not static assets. Apply the policy
// even when a malformed URL or failed authentication never reaches a route.
function protectResponse(request: FastifyRequest, reply: FastifyReply): void {
  if (request.url.split("?", 1)[0] !== "/health") reply.header("Cache-Control", "no-store");
}

function routeNotFound(_request: FastifyRequest, reply: FastifyReply) {
  return sendError(reply, new AppError(404, "not_found", "Route not found"));
}

export function buildApp(deps: Deps, logStream?: NodeJS.WritableStream): FastifyInstance {
  const origins = readClientOrigins(process.env.AXIS_ALLOWED_CLIENT_ORIGINS);
  const app = Fastify({
    bodyLimit: 1048576,
    exposeHeadRoutes: false,
    // Let the Series route return its own 404 for identifiers over 64 characters.
    routerOptions: { maxParamLength: Number.MAX_SAFE_INTEGER },
    ajv: {
      customOptions: { removeAdditional: false, coerceTypes: false, allErrors: true },
    },
    requestIdHeader: false,
    logController: new LogController({ disableRequestLogging: true }),
    logger: logStream ? { level: "info", stream: logStream }
      : process.env.NODE_ENV === "test" ? false : { level: "info" },
    frameworkErrors(error, request, reply) {
      // Routing errors occur before the regular request hooks.
      protectResponse(request, reply);
      if (origins.size && applyCors(request, reply, origins)) return;
      try {
        identifyRequest(request);
      } catch (error) {
        return handleError(error as AppError, request, reply);
      }
      return handleError(error, request, reply);
    },
  });
  app.removeContentTypeParser("text/plain");

  app.setErrorHandler(handleError);
  app.addHook("onResponse", (request, reply, done) => {
    request.log.info({ event: "request_completed", route: request.routeOptions.url, statusCode: reply.statusCode });
    done();
  });
  app.setNotFoundHandler(routeNotFound);
  app.addHook("onRequest", async (request, reply) => { protectResponse(request, reply); });
  app.addHook("onSend", async (request, reply, payload) => {
    protectResponse(request, reply);
    return payload;
  });
  registerCors(app, origins);
  registerIdentity(app);
  app.addHook("onRequest", async (request, reply) => {
    if (request.is404) return routeNotFound(request, reply);
  });

  app.get("/health", async () => ({ status: "ok" }));
  registerSeriesRoutes(app, deps);
  registerScrapRoutes(app, deps);
  registerNamedCutRoutes(app, deps);
  registerCorpusRoutes(app, deps);
  registerDraftRoutes(app, deps);
  registerVersionRoutes(app, deps);
  registerPullBackRoutes(app, deps);
  registerSnapshotCaptureRoutes(app, deps);
  registerSnapshotLabelRoutes(app, deps);
  return app;
}
