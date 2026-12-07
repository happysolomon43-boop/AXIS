import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, expect, test } from "vitest";
import { runMigrations } from "../src/db/migrate.js";
import { getSeriesTree } from "../src/series/repo.js";
import { makePool, resetDb } from "./helpers.js";
import { A, B, E, F, G, K, K2, S, T, Z, seedRange, protectedState } from "./chapter-range-fixtures.js";

const pool = makePool();
const filename = "0020_binder_groups.sql";
const dir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const down = () => readFile(new URL("../db/rollback/0020_binder_groups.down.sql", import.meta.url), "utf8");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const registrations = async () => (await pool.query("SELECT * FROM schema_migrations ORDER BY filename")).rows;
const groups = async () => (await pool.query("SELECT * FROM binder_groups ORDER BY id")).rows;
const revisions = async () => (await pool.query<{ id: string; parts_revision: string }>("SELECT id, parts_revision FROM books ORDER BY id")).rows;
const insert = "INSERT INTO binder_groups(series_id,book_id,name,first_chapter_id,last_chapter_id) VALUES($1,$2,$3,$4,$5) RETURNING *";
const legacyState = async () => {
  const state = await protectedState(pool);
  state.books = (state.books as {row: Record<string, unknown>}[]).map(({row}) => {
    const {parts_revision: _private, ...legacy} = row;
    return {row: legacy};
  }).sort((a,b) => {
    const x = JSON.stringify(a.row), y = JSON.stringify(b.row);
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return state;
};

async function seedLegacy() {
  await seedRange(pool);
  for (const [series, chapter, actor] of [[S,B,"usr_aa"],[S,E,"usr_aa"],[T,G,"usr_bb"]]) {
    const {rows} = await pool.query("SELECT commit_inputs($1,'corpus',$2,'chapter.version.append',$3::jsonb) AS result",
      [series,actor,JSON.stringify([{kind:"chapter_version",chapter_id:chapter,content:"Existing chapter text.",source:"draft_edit",activate:true}])]);
    await pool.query("INSERT INTO chapter_drafts(chapter_id,base_version,content,revision) VALUES($1,$2,'Existing draft text.',1)",
      [chapter,rows[0].result.ids[0]]);
  }
}

beforeEach(() => resetDb(pool));
afterAll(async () => { await resetDb(pool); await pool.end(); });

test("AC1 exact additive schema, legacy data and public DTO preserved; invalid references and names roll back", async () => {
  await pool.query(await down());
  try {
    expect(await registrations()).toHaveLength(19);
    await seedLegacy();
    const before = await legacyState(), dto = await getSeriesTree(pool,"usr_aa",S);
    expect(await runMigrations(pool,dir)).toEqual([filename]);
    expect(await legacyState()).toEqual(before);
    expect(await getSeriesTree(pool,"usr_aa",S)).toEqual(dto);
    expect(await groups()).toEqual([]);
    const revisionRows = await revisions();
    expect(revisionRows.map(row=>row.id)).toEqual([K,K2,F,Z]);
    expect(revisionRows.every(row=>uuid.test(row.parts_revision))).toBe(true);
    const constraints = (await pool.query("SELECT conname,contype,condeferrable,condeferred,confupdtype,confdeltype,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='binder_groups'::regclass")).rows;
    const foreignKeys = constraints.filter(row=>row.contype==="f");
    expect(foreignKeys).toHaveLength(3);
    expect(foreignKeys.every(row=>row.condeferrable&&row.condeferred&&row.confupdtype==="a"&&row.confdeltype==="r")).toBe(true);
    for (const definition of ["FOREIGN KEY (book_id, series_id) REFERENCES books(id, series_id)", "FOREIGN KEY (first_chapter_id, book_id) REFERENCES chapters(id, book_id)", "FOREIGN KEY (last_chapter_id, book_id) REFERENCES chapters(id, book_id)"]) {
      expect(foreignKeys.some(row=>row.definition.startsWith(definition))).toBe(true);
    }
    expect((await pool.query("SELECT conname FROM pg_constraint WHERE conname IN ('books_parts_revision_v4','books_id_series_id_unique','chapters_id_book_id_unique') ORDER BY conname")).rows.map(row=>row.conname))
      .toEqual(["books_id_series_id_unique","books_parts_revision_v4","chapters_id_book_id_unique"]);
    expect((await pool.query("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='binder_groups_book_id_idx'")).rows[0]?.indexdef).toContain("(book_id)");
    expect((await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='binder_groups' ORDER BY ordinal_position")).rows.map(row=>row.column_name))
      .toEqual(["id","series_id","book_id","name","first_chapter_id","last_chapter_id","collapsed"]);
    const {rows:[part]} = await pool.query(insert,[S,K,"Part One",B,A]);
    expect(part).toEqual({id:expect.stringMatching(/^part_[0-9a-f]{12}$/),series_id:S,book_id:K,name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false});
    for (const values of [[T,K,"Invalid",B,A],[S,K,"Invalid",E,A],[S,K,"Invalid",B,G],[S,Z,"Invalid",B,A]]) {
      await expect(pool.query(insert,values)).rejects.toMatchObject({code:"23503"});
    }
    for (const name of [""," "," leading","trailing ","one\ntwo","one\rtwo","x".repeat(201)]) {
      await expect(pool.query(insert,[S,K,name,B,A])).rejects.toMatchObject({code:"23514"});
    }
    await expect(pool.query("UPDATE binder_groups SET id='part_00000000000A' WHERE id=$1",[part.id])).rejects.toMatchObject({code:"23514"});
    await expect(pool.query("UPDATE books SET parts_revision='00000000-0000-0000-0000-000000000000' WHERE id=$1",[K])).rejects.toMatchObject({code:"23514",constraint:"books_parts_revision_v4"});
    expect(await groups()).toEqual([part]);
    expect(await revisions()).toEqual(revisionRows);
    expect(await legacyState()).toEqual(before);
    expect(await getSeriesTree(pool,"usr_aa",S)).toEqual(dto);
    const registered = await registrations();
    await expect(pool.query(await down())).rejects.toMatchObject({message:"Cannot remove nonempty binder_groups"});
    expect(await registrations()).toEqual(registered);
    expect(await groups()).toEqual([part]);
    expect(await revisions()).toEqual(revisionRows);
    expect(await legacyState()).toEqual(before);
  } finally {
    await runMigrations(pool,dir);
  }
});

test("AC2 independently empty rollback and reapply preserve all legacy rows and regenerate only private revisions", async () => {
  await seedLegacy();
  const before = await legacyState(), oldRevisions = await revisions(), registered = await registrations();
  expect(await groups()).toEqual([]);
  try {
    await pool.query(await down());
    expect(await registrations()).toEqual(registered.filter(row=>row.filename!==filename));
    expect((await pool.query("SELECT to_regclass('binder_groups') AS groups")).rows).toEqual([{groups:null}]);
    expect((await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='books' AND column_name='parts_revision'")).rows).toEqual([]);
    expect((await pool.query("SELECT conname FROM pg_constraint WHERE conname IN ('books_parts_revision_v4','books_id_series_id_unique','chapters_id_book_id_unique')")).rows).toEqual([]);
    expect(await legacyState()).toEqual(before);
    expect(await runMigrations(pool,dir)).toEqual([filename]);
    expect(await groups()).toEqual([]);
    expect(await legacyState()).toEqual(before);
    const next = await revisions();
    expect(next.map(row=>row.id)).toEqual(oldRevisions.map(row=>row.id));
    for(const row of next) {
      expect(row.parts_revision).toMatch(uuid);
      expect(row.parts_revision).not.toBe(oldRevisions.find(old=>old.id===row.id)!.parts_revision);
    }
  } finally { await runMigrations(pool,dir); }
});
