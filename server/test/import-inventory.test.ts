import { afterAll, beforeEach, expect, test } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runMigrations } from "../src/db/migrate.js";
import { buildApp } from "../src/app.js";
import { canonicalInventory, validateAdmission, type Admission, type ImportItem } from "../src/import/inventory-contract.js";
import { readImportInventory, stageImportInventory } from "../src/import/inventory-repo.js";
import { makePool, resetDb } from "./helpers.js";
import { protectedState, seedRange, S, T } from "./chapter-range-fixtures.js";

const pool = makePool();
const owner = "usr_aa";
const otherOwner = "usr_bb";
const migration = "0021_import_inventory.sql";
const down = () => readFile(new URL("../db/rollback/0021_import_inventory.down.sql", import.meta.url), "utf8");
const migrations = fileURLToPath(new URL("../db/migrations", import.meta.url));
const fingerprint = "2".repeat(64);
const fixture: ImportItem = {
  kind: "other", source_id: "chapter_001", path: "Book A/first", fingerprint,
  labels: ["One", "Two"], links: ["source-local:14"], anchor: { quote: "Fable" },
  payload: { z: [false, 1, "b"], a: "unclassified" },
};
const admission = (change: Partial<Admission> = {}): Admission => ({
  series_id: S, adapter: "docx", project_kind: "source", project_id: "Example Project",
  source_hash: "a".repeat(64), items: [fixture, fixture], ...change,
});
const counts = async () => (await pool.query(
  "SELECT (SELECT count(*)::int FROM import_runs) AS runs,(SELECT count(*)::int FROM import_items) AS items",
)).rows[0];
const registry = async () => (await pool.query("SELECT filename FROM schema_migrations ORDER BY filename"))
  .rows.map((r: { filename: string }) => r.filename);
const open = (input = admission()) => stageImportInventory(pool, owner, input);
beforeEach(async () => { await resetDb(pool); await seedRange(pool); });
afterAll(async () => { await resetDb(pool); await pool.end(); });

test("uses only dense exact JSON and preserves raw values, ordered clues and canonical key order", () => {
  const a = canonicalInventory([fixture]);
  expect(a.items).toEqual([fixture]);
  expect(canonicalInventory([{ ...fixture, payload: { a: "unclassified", z: [false, 1, "b"] } }]).digest)
    .toBe(a.digest);
  const second = { ...fixture, source_id: null, path: null, anchor: null, payload: "Raw unclassified text" };
  expect(canonicalInventory([fixture, second]).digest).not.toBe(canonicalInventory([second, fixture]).digest);
  expect(canonicalInventory([second]).items).toEqual([second]);
  expect(canonicalInventory([]).items).toEqual([]);
  expect(canonicalInventory([{ ...fixture, payload: null }]).items[0]?.payload).toBeNull();
  expect(canonicalInventory([{ ...fixture, payload: "🌒" }]).items[0]?.payload).toBe("🌒");
  const cyclic: { self?: unknown } = {}; cyclic.self = cyclic;
  let deep: unknown = []; for (let i = 0; i < 48; i++) deep = [deep];
  let effect = false; const accessor = { ...fixture };
  Object.defineProperty(accessor, "payload", { enumerable: true, get() { effect = true; return "ignored"; } });
  for (const input of [
    [{ ...fixture, extra: true }], [{ ...fixture, kind: "unknown" }], [{ ...fixture, anchor: [] }],
    [{ ...fixture, labels: ["x".repeat(1025)] }], [{ ...fixture, links: Array(257).fill("x") }],
    [{ ...fixture, source_id: "🌒".repeat(257) }], [{ ...fixture, path: "p\0q" }],
    [{ ...fixture, fingerprint: fingerprint + "\n" }], [fixture, , fixture], Array(257).fill(fixture),
    [{ ...fixture, payload: "x".repeat(1_048_576) }], [{ ...fixture, payload: deep }],
    [{ ...fixture, payload: cyclic }], [{ ...fixture, payload: NaN }], [{ ...fixture, payload: new Date() }],
    [{ ...fixture, payload: "\ud800" }], [{ ...fixture, payload: { hidden: undefined } }], [accessor],
  ]) expect(() => canonicalInventory(input)).toThrow("invalid_inventory");
  expect(effect).toBe(false);
  expect(() => validateAdmission(admission({ adapter: "md" as "docx" }))).toThrow("invalid_inventory");
  expect(() => validateAdmission(admission({ project_kind: "assigned", project_id: "fake" }))).toThrow("invalid_inventory");
});

test("one actual concurrent receipt, exact no-op replay, changed hash and scope remain independent", async () => {
  const before = await protectedState(pool);
  const first = admission();
  const [a,b] = await Promise.all([open(first), open(first)]);
  expect(a).toEqual(b);
  expect(a).toEqual({ ...first, run_id: expect.any(String), status: "planned",
    inventory_sha256: canonicalInventory(first.items).digest });
  expect(await counts()).toEqual({runs:1,items:2});
  const raw = await pool.query("SELECT ordinal,class,destination_ref,status,ruling_ids,xmin::text FROM import_items ORDER BY ordinal");
  expect(raw.rows.map(({ xmin: _xmin, ...r }) => r)).toEqual([1,2].map(ordinal =>
    ({ ordinal, class:null,destination_ref:null,status:null,ruling_ids:[] })));
  expect(await open(first)).toEqual(a);
  expect((await pool.query("SELECT ordinal,class,destination_ref,status,ruling_ids,xmin::text FROM import_items ORDER BY ordinal")).rows)
    .toEqual(raw.rows);
  await expect(open(admission({ items:[fixture] }))).rejects.toMatchObject({ code: "import_replay_conflict" });
  expect(await counts()).toEqual({runs:1,items:2});
  const changed = await open(admission({source_hash:"b".repeat(64),items:[{...fixture,payload:null}]}));
  const assigned = await open(admission({project_kind:"assigned", project_id:"00000000-0000-4000-8000-000000000001"}));
  const namedLikeAssigned = await open(admission({project_kind:"source", project_id:assigned.project_id}));
  const capital = await open(admission({project_id:"example project"}));
  const foreign = await stageImportInventory(pool, otherOwner, admission({series_id:T}));
  const epub = await open(admission({adapter:"epub",items:[]}));
  expect(new Set([a,changed,assigned,namedLikeAssigned,capital,foreign,epub].map(r=>r.run_id)).size).toBe(7);
  expect(await readImportInventory(pool, owner, S, a.run_id)).toEqual(a);
  expect(await readImportInventory(pool, owner, S, changed.run_id)).toEqual(changed);
  expect(changed.items[0]?.payload).toBeNull();
  expect(await readImportInventory(pool, owner, S, epub.run_id)).toEqual(epub);
  expect(await protectedState(pool)).toEqual(before);
});

test("owner lookup is nondisclosing and a broken persisted inventory is never a valid receipt", async () => {
  const a = await open();
  for (const [actor, series, run] of [[otherOwner,S,a.run_id],[owner,T,a.run_id],[owner,S,"unsafe"],[owner,S,a.run_id+"\n"]] as const) {
    await expect(readImportInventory(pool,actor,series,run)).rejects.toMatchObject({code:"import_not_found",message:"import_not_found"});
  }
  await expect(stageImportInventory(pool,otherOwner,{series_id:S,items:undefined})).rejects.toMatchObject({code:"import_not_found"});
  await expect(open(admission({ project_id: "bad\0id" }))).rejects.toMatchObject({code:"invalid_inventory"});
  expect(await counts()).toEqual({runs:1,items:2});
  await pool.query("DELETE FROM import_items WHERE run_id=$1 AND ordinal=2",[a.run_id]);
  await expect(readImportInventory(pool, owner, S, a.run_id)).rejects.toMatchObject({code:"import_replay_conflict"});
  await expect(open()).rejects.toMatchObject({code:"import_replay_conflict"});
  const app = buildApp({pool});
  try {
    const r = await app.inject({ method:"POST", url:`/series/${S}/import`, headers:{"x-axis-user":owner}, payload:{} });
    expect(r.statusCode).toBe(404);
  } finally { await app.close(); }
});

test("validates the exact additive migration, indexes, owner scope FK and reversible empty-only down", async () => {
  const before = await protectedState(pool);
  const registered = await registry();
  await pool.query(await down());
  expect(await registry()).toEqual(registered.filter(x=>x!==migration));
  expect((await pool.query("SELECT to_regclass('import_runs') run,to_regclass('import_items') items")).rows)
    .toEqual([{run:null,items:null}]);
  expect(await runMigrations(pool,migrations)).toEqual([migration]);
  expect(await protectedState(pool)).toEqual(before);
  const r = await open();
  const item =
    "INSERT INTO import_items(run_id,series_id,ordinal,kind,fingerprint,labels,links,payload) VALUES($1,$2,3,$3,$4,'[]','[]','null')";
  await expect(pool.query(item,[r.run_id,T,"other",fingerprint])).rejects.toMatchObject({code:"23503"});
  await expect(pool.query(item,[r.run_id,S,"unknown",fingerprint])).rejects.toMatchObject({code:"23514"});
  const indexes = (await pool.query("SELECT indexdef FROM pg_indexes WHERE tablename='import_items'")).rows;
  expect(indexes).toEqual(expect.arrayContaining([
    {indexdef:expect.stringMatching(/import_items_run_source_idx.*\(run_id, source_id\)/)},
    {indexdef:expect.stringMatching(/import_items_series_fingerprint_idx.*\(series_id, fingerprint\)/)},
  ]));
  await expect(pool.query(await down())).rejects.toThrow("Cannot remove nonempty import inventory");
  expect(await registry()).toEqual(registered);
  expect(await readImportInventory(pool,owner,S,r.run_id)).toEqual(r);
  expect(await protectedState(pool)).toEqual(before);
});

test("Break-It Probe: a failed second item rolls back the run and exact clean retry inserts once", async () => {
  const before = await protectedState(pool);
  const probe = admission({project_id:"probe project", items:[fixture,{...fixture,source_id:"p2"}]});
  try {
    await pool.query(`
      CREATE FUNCTION d39_probe_second_item() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.ordinal=2 THEN RAISE EXCEPTION 'd39 isolated probe'; END IF;
        RETURN NEW;
      END; $$;
      CREATE TRIGGER d39_probe_second BEFORE INSERT ON import_items
        FOR EACH ROW EXECUTE FUNCTION d39_probe_second_item()`);
    await expect(open(probe)).rejects.toThrow("d39 isolated probe");
    expect(await counts()).toEqual({runs:0,items:0});
    expect(await protectedState(pool)).toEqual(before);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS d39_probe_second ON import_items; DROP FUNCTION IF EXISTS d39_probe_second_item()");
  }
  const actual = await open(probe);
  expect(actual.items).toEqual(probe.items);
  expect(await open(probe)).toEqual(actual);
  expect(await counts()).toEqual({runs:1,items:2});
  expect(await protectedState(pool)).toEqual(before);
});
