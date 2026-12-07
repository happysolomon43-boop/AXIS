import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, expect, test } from "vitest";
import { createChapterWithFirstVersion } from "../src/corpus/repo.js";
import { runMigrations } from "../src/db/migrate.js";
import { makePool, resetDb } from "./helpers.js";
import { seedSeries } from "./seed.js";

const pool = makePool();
const migration = "0019_revision_mark_token.sql";
const dir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const down = () => readFile(new URL("../db/rollback/0019_revision_mark_token.down.sql", import.meta.url), "utf8");
const rows = async () => (await pool.query("SELECT * FROM chapter_pullbacks ORDER BY chapter_id")).rows;
const registrations = async () => (await pool.query("SELECT * FROM schema_migrations ORDER BY filename")).rows;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
beforeEach(() => resetDb(pool));
afterAll(async () => { await resetDb(pool); await pool.end(); });

test("AC1 and AC2: legacy mark pairs, generation rules and reversible token-only migration", async () => {
  const { seriesId, bookId } = await seedSeries(pool, "usr_aa");
  const a = await createChapterWithFirstVersion(pool, "usr_aa", {id:bookId,series_id:seriesId}, "River.", "draft_edit");
  const b = await createChapterWithFirstVersion(pool, "usr_aa", {id:bookId,series_id:seriesId}, "Brook.", "draft_edit");
  const next = await pool.query("SELECT commit_inputs($1,'corpus','usr_aa','chapter.version.append',$2::jsonb) AS result", [seriesId, JSON.stringify([{kind:"chapter_version",chapter_id:a.chapter.id,content:"River.",source:"draft_edit"}])]);
  const v2 = next.rows[0].result.ids[0];
  const document = [{kind:"heading",text:"North",paragraph_id:null},{kind:"paragraph",text:"River.",paragraph_id:"b_000000000002"}];
  const lineage = [{kind:"merge",old_id:"dp_00000000-0000-4000-8000-000000000001",new_id:"b_000000000002"}];
  await pool.query("INSERT INTO chapter_drafts(chapter_id,base_version,content,revision,editor_document,paragraph_lineage) VALUES($1,$2,$3,2,$4::jsonb,$5::jsonb)", [a.chapter.id,v2,"# North\n\nRiver.",JSON.stringify(document),JSON.stringify(lineage)]);
  const heads = async () => (await pool.query("SELECT * FROM chapter_drafts ORDER BY chapter_id")).rows;
  const head = await heads();
  await pool.query(await down());
  try {
    const beforeRegistrations = await registrations();
    expect(beforeRegistrations).toHaveLength(19);
    await pool.query("INSERT INTO chapter_pullbacks(chapter_id,book_version) VALUES($1,$2),($3,$4)", [a.chapter.id,a.version.id,b.chapter.id,b.version.id]);
    const legacy = await rows();
    expect(await runMigrations(pool,dir)).toEqual([migration]);
    const migrated = await rows();
    expect(migrated.map(({revision_token,...pair})=>pair)).toEqual(legacy);
    expect(migrated.every(row=>uuid.test(row.revision_token))).toBe(true);
    expect(new Set(migrated.map(row=>row.revision_token)).size).toBe(2);
    const original = migrated.find(row=>row.chapter_id===a.chapter.id)!;
    await pool.query("UPDATE chapter_pullbacks SET revision_token=gen_random_uuid() WHERE chapter_id=$1",[a.chapter.id]);
    expect(await rows()).toEqual(migrated);
    await pool.query("UPDATE chapter_pullbacks SET book_version=$2 WHERE chapter_id=$1",[a.chapter.id,v2]);
    const changed = await rows();
    const updated = changed.find(row=>row.chapter_id===a.chapter.id)!;
    expect(updated.book_version).toBe(v2);
    expect(updated.revision_token).not.toBe(original.revision_token);
    expect(updated.revision_token).toMatch(uuid);
    const third = await createChapterWithFirstVersion(pool,"usr_aa",{id:bookId,series_id:seriesId},"Third.","draft_edit");
    await expect(pool.query("INSERT INTO chapter_pullbacks(chapter_id,book_version,revision_token) VALUES($1,$2,'00000000-0000-0000-0000-000000000000')",[third.chapter.id,third.version.id])).rejects.toMatchObject({code:"23514",constraint:"chapter_pullbacks_revision_token_v4"});
    await pool.query(await down());
    expect(await registrations()).toEqual(beforeRegistrations);
    expect(await rows()).toEqual(changed.map(({revision_token,...pair})=>pair));
    expect(await heads()).toEqual(head);
    expect(await runMigrations(pool,dir)).toEqual([migration]);
    const reapplied = await rows();
    expect(reapplied.map(({revision_token,...pair})=>pair)).toEqual(changed.map(({revision_token,...pair})=>pair));
    for(const row of reapplied) {
      expect(row.revision_token).toMatch(uuid);
      expect(row.revision_token).not.toBe(changed.find(old=>old.chapter_id===row.chapter_id)!.revision_token);
    }
    expect(await heads()).toEqual(head);
  } finally { await runMigrations(pool,dir); }
});
