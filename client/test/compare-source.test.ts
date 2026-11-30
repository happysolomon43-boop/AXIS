import { expect, test } from "vitest";
import { getCompareSource } from "../src/history/compareSources";
import { chapter, chapterPath, working, rawV1, text, textPath, ok, v1, v3 } from "./d20Fixtures";
import { mockApi } from "./helpers";

const path = chapterPath + "/working-state?view=editor-lineage";
const head = () => getCompareSource(chapter.id, "draft-head");
const empty = { ...working, draft: { ...working.draft!, content: "", blocks: [] } };

test("AXB-0206 AC1/AC4 exact saved and head sources, request order and empty present draft", async () => {
  const { calls } = mockApi([
    { method: "GET", path: textPath(v1), reply: ok(text(v1)) },
    { method: "GET", path, reply: (_, n) => ok(n === 0 ? working : empty) },
  ]);
  expect(await getCompareSource(chapter.id, v1)).toEqual({ kind: "version", id: v1, content: rawV1 });
  expect(await head()).toEqual({ kind: "draft-head", id: "draft-head", base_version: v3, base_version_no: 3, revision: 1, content: "Keep my line." });
  expect(await head()).toEqual({ kind: "draft-head", id: "draft-head", base_version: v3, base_version_no: 3, revision: 1, content: "" });
  expect(calls.map(({ method, path, body }) => [method, path, body])).toEqual([
    ["GET", textPath(v1), undefined], ["GET", path, undefined], ["GET", path, undefined],
  ]);
});

test("AXB-0206 AC2 absent draft uses latest, not active version", async () => {
  const { calls } = mockApi([{ method: "GET", path, reply: ok({ ...working, draft: null }) }]);
  expect(await head()).toEqual({ kind: "draft-head", id: "draft-head", base_version: v3, base_version_no: 3, revision: 0, content: "" });
  expect(calls).toHaveLength(1);
});

test("AXB-0206 AC3 fails closed on H7 malformed projections and raw content", async () => {
  const bad = [
    { ...working, chapter: { ...chapter, id: "ch_000000000002" } },
    { ...working, draft: { ...working.draft!, base_version: v1 } },
    { ...working, version: null, draft: null, active_version_id: null, sync: { state: "draft_only", same: false } },
    ...["\u0000", "\ud800", "🌒".repeat(1_000_001)].map(content => ({ ...working, draft: { ...working.draft!, content, blocks: [{ ordinal: 1, kind: "paragraph", text: content, block_uid: null }] } })),
    Object.fromEntries(Object.entries(working).filter(([key]) => key !== "paragraph_lineage")),
    { ...working, version: { ...working.version!, version_no: Number.MAX_SAFE_INTEGER + 1 } },
  ];
  const { calls } = mockApi([{ method: "GET", path, reply: (_, n) => n < bad.length ? ok(bad[n]) : { status: 201, body: working } }]);
  for (const _ of bad) await expect(head()).rejects.toMatchObject({ name: "ApiError", status: 200, code: "unreadable", details: null });
  await expect(head()).rejects.toMatchObject({ status: 201, code: "unreadable", details: null });
  expect(calls).toHaveLength(bad.length + 1);
});

test.each([[401, "auth_required", "Missing or invalid X-Axis-User header"], [404, "not_found", "Chapter not found"], [500, "internal", "Internal error"], [0, "network", ""]] as const)(
  "AXB-0206 AC3 propagates %i %s", async (status, code, message) => {
    const { calls } = mockApi([{ method: "GET", path, reply: status === 0 ? "network" : { status, body: { error: { code, message, details: null } } } }]);
    await expect(head()).rejects.toMatchObject({ name: "ApiError", status, code, details: null, ...(status === 0 ? {} : { message }) });
    expect(calls).toHaveLength(1);
  },
);
