import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.js";
import { requireUser } from "../auth.js";
import { AppError } from "../errors.js";
import { captureIdPattern, captureScrap, listScraps, seriesNotFound, seriesPattern, validText } from "./repo.js";

const path = "/series/:id/scraps";
const invalid = (name: string, message: string) =>
  new AppError(400, "validation_failed", "Request validation failed", {errors:[{path:name,message}]});

export function registerScrapRoutes(app: FastifyInstance, {pool}: Deps): void {
  app.get<{Params:{id:string}}>(path, async request => {
    const actor = requireUser(request), series = request.params.id;
    if (!seriesPattern.test(series)) throw seriesNotFound();
    const q = request.query as Record<string,unknown>;
    const keys = Object.keys(q);
    const before = q.before;
    if (keys.length === 0) return listScraps(pool,series,actor,null);
    if (keys.length !== 1 || typeof before !== "string" || !captureIdPattern.test(before)) {
      throw invalid("/before","must be a UUID v4");
    }
    return listScraps(pool,series,actor,before);
  });
  app.post<{Params:{id:string};Body:{request_id?:unknown;content?:unknown}}>(
    path,{bodyLimit:65536},async (request,reply) => {
      const actor = requireUser(request), series = request.params.id;
      if (!seriesPattern.test(series)) throw seriesNotFound();
      if (Object.keys(request.query as object).length !== 0) throw invalid("/","query must be empty");
      const b = request.body;
      if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).length !== 2) {
        throw invalid("/","must contain request_id and content only");
      }
      if (typeof b.request_id !== "string" || !captureIdPattern.test(b.request_id)) {
        throw invalid("/request_id","must be a UUID v4");
      }
      if (!validText(b.content)) throw invalid("/content","must be nonblank plain text of at most 12288 UTF-8 bytes");
      const result = await captureScrap(pool,series,actor,b.request_id,b.content);
      return reply.code(result.created ? 201 : 200).send(result.item);
    },
  );
}
