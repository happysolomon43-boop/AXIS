import { afterAll, beforeEach, expect, test } from "vitest";
import { makePool, observedWriteGuard, resetDb } from "./helpers.js";
import { alice, bob, fixture, labels, state } from "./namedCutsFixtures.js";
import type { DraftSceneHintsState } from "../src/drafts/repository.js";

const pool = makePool();
const content = "Cloud.\n\n***\n\nSea.";
const selector = "?view=draft-scene-hints";
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

test("returns exact immutable hints for the current owner, with no mutation or legacy shape change", async () => {
  const f = await fixture(pool);
  try {
    const { chapter } = await f.create(content);
    const path = "/chapters/" + chapter.id;
    const hints = [{ pov: "Mara", location: "Pier", time: "Dusk", time_mode: "flashback" }, null];
    const written = await f.app.inject({ method: "POST", url: path + "/versions", headers: alice,
      payload: { content, hints, ...await observedWriteGuard(pool, chapter.id) } });
    expect(written.statusCode, written.body).toBe(201);
    const { version } = written.json();
    const get = (query: string, headers: Record<string, string> = alice) => f.app.inject({ method: "GET", url: path + "/working-state" + query, headers });
    const projection = (r: Awaited<ReturnType<typeof get>>) => r.json<DraftSceneHintsState>().draft_scene_hints;
    const expected = {
      state: "exact", base_version: version.id, base_revision: 0, hints_hash: version.hints_hash,
      scenes: [
        { ordinal: 1, first_block: 1, last_block: 1, ...hints[0] },
        { ordinal: 2, first_block: 3, last_block: 3, pov: null, location: null, time: null, time_mode: "linear" },
      ],
    };
    expect(version.hints_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(projection(await get(selector))).toEqual(expected);
    expect((await f.head(chapter.id, version.id, content)).statusCode).toBe(200);
    await pool.query("UPDATE books SET status='released' WHERE id=$1", [f.bookId]);
    const before = await state(pool), names = await labels(pool);
    const opted = await get(selector), legacy = await get("");
    expect(opted.statusCode).toBe(200);
    expect(opted.headers["cache-control"]).toBe("no-store");
    expect(projection(opted)).toEqual({ ...expected, base_revision: 1 });
    const { draft_scene_hints: _, ...rest } = opted.json<DraftSceneHintsState>();
    expect(rest).toEqual(legacy.json());
    expect((await get(selector + "&view=draft-scene-hints")).json()).toEqual(legacy.json());
    expect((await get("?view=editor-lineage")).json()).not.toHaveProperty("draft_scene_hints");
    expect((await get(selector, {})).statusCode).toBe(401);
    const outsider = await get(selector, bob);
    const missing = await f.app.inject({ method: "GET", url: "/chapters/ch_000000000000/working-state" + selector, headers: alice });
    expect(outsider.statusCode).toBe(404);
    expect(outsider.json()).toEqual(missing.json());
    expect(await state(pool)).toEqual(before);
    expect(await labels(pool)).toEqual(names);
  } finally { await f.app.close(); }
});

test.each(["Cloud.\r\n\r\n***\r\n\r\nSea.", "Sea.\n\n***\n\nCloud.", "Cloud.\n\nSea."])(
  "does not imply hint location after non-identical Draft bytes", async (changed) => {
    const f = await fixture(pool);
    try {
      const { chapter, version } = await f.create(content);
      expect((await f.head(chapter.id, version.id, changed)).statusCode).toBe(200);
      const response = await f.app.inject({ method: "GET", url: "/chapters/" + chapter.id + "/working-state" + selector, headers: alice });
      expect(response.statusCode).toBe(200);
      expect(response.json<DraftSceneHintsState>().draft_scene_hints).toEqual({
        state: "unproved", base_version: version.id, base_revision: 1, hints_hash: null, scenes: [],
      });
    } finally { await f.app.close(); }
  },
);

test("distinguishes an exact empty version from no immutable version", async () => {
  const f = await fixture(pool);
  try {
    const empty = await f.create("");
    const unversioned = (await pool.query<{ id: string }>(
      "INSERT INTO chapters (book_id, order_key) VALUES ($1,'0000009000') RETURNING id", [f.bookId],
    )).rows[0]!;
    const get = (id: string) => f.app.inject({ method: "GET", url: "/chapters/" + id + "/working-state" + selector, headers: alice });
    const exact = await get(empty.chapter.id), none = await get(unversioned.id);
    expect(exact.statusCode).toBe(200);
    expect(none.statusCode).toBe(200);
    expect(exact.json<DraftSceneHintsState>().draft_scene_hints).toEqual({
      state: "exact", base_version: empty.version.id, base_revision: 0, hints_hash: empty.version.hints_hash, scenes: [],
    });
    expect(none.json<DraftSceneHintsState>().draft_scene_hints).toEqual({
      state: "no_version", base_version: null, base_revision: 0, hints_hash: null, scenes: [],
    });
  } finally { await f.app.close(); }
});
