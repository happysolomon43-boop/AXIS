import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, expect, test } from "vitest";
import type { Pool, PoolClient } from "pg";
import { runMigrations } from "../src/db/migrate.js";
import { readNamedSnapshotRangeCandidate } from "../src/named-cuts/range-preflight.js";
import { makePool, resetDb } from "./helpers.js";
import { fixture, labels, state } from "./namedCutsFixtures.js";

const pool = makePool(), owner = "usr_alice", foreign = "usr_bob";
const down = await readFile(new URL("../db/rollback/0024_named_snapshot_ranges.down.sql", import.meta.url), "utf8");
const migration = "0024_named_snapshot_ranges.sql";
const migrations = fileURLToPath(new URL("../db/migrations/", import.meta.url));
const inventory = async () => (await pool.query<{ filename: string }>("SELECT filename FROM schema_migrations ORDER BY filename")).rows.map(r => r.filename);
const count = async () => Number((await pool.query("SELECT count(*) AS count FROM named_snapshot_ranges")).rows[0].count);
const membersFrom = (...chapters: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["create"]>>[]) =>
  chapters.map(({ chapter, version }) => ({ chapter_id: chapter.id, version_id: version.id }));
const insert = (db: Pool | PoolClient, series: string, book: string, l: string | number, members: unknown) =>
  db.query(`INSERT INTO named_snapshot_ranges(series_id,book_id,l_seq,label,members) VALUES ($1,$2,$3,'Range fixture',$4::jsonb)
    RETURNING id,series_id,book_id,l_seq,members,pack_pins`, [series, book, l, JSON.stringify(members)]);
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

test("stores only exact all-or-nothing ordered immutable references, and deleting a label does not touch books", async () => {
  const f = await fixture(pool), other = await fixture(pool);
  try {
    const a=await f.create("First."), b=await f.create("Middle."), c=await f.create("Last."), x=await other.create("Different Series.");
    const all=membersFrom(a,b,c), before=await state(pool), names=await labels(pool);
    const malformed=[
      {}, [], all.slice(0,1), [all[0],all[2]], [...all].reverse(), [all[0],all[0]],
      [all[0],{...all[1],version_id:all[0]!.version_id}], [all[0],membersFrom(x)[0]],
      [all[0],{...all[1],name:"not a coordinate"}], [all[0],{...all[1],chapter_id:null}],
    ];
    for (const bad of malformed) {
      await expect(insert(pool,f.seriesId,f.bookId,c.version.l_seq,bad)).rejects.toMatchObject({ code:"AX002" });
      expect(await count()).toBe(0);
    }
    await expect(insert(pool,f.seriesId,other.bookId,c.version.l_seq,all)).rejects.toMatchObject({ code:"AX002" });
    await expect(insert(pool,f.seriesId,f.bookId,a.version.l_seq,all)).rejects.toMatchObject({ code:"AX002" });
    await expect(insert(pool,f.seriesId,f.bookId,b.version.l_seq,membersFrom(a,b))).rejects.toMatchObject({ code:"AX002" });
    await expect(insert(pool,f.seriesId,f.bookId,c.version.l_seq + 100,all)).rejects.toMatchObject({ code:"23503" });
    const result=await insert(pool,f.seriesId,f.bookId,c.version.l_seq,all), row=result.rows[0];
    expect(row).toMatchObject({series_id:f.seriesId,book_id:f.bookId,l_seq:String(c.version.l_seq),members:all,pack_pins:{}});
    await expect(pool.query("UPDATE named_snapshot_ranges SET label=label WHERE id=$1",[row.id])).rejects.toMatchObject({ code:"AX001" });
    await pool.query("DELETE FROM named_snapshot_ranges WHERE id=$1",[row.id]);
    expect(await count()).toBe(0);
    expect(await state(pool)).toEqual(before);
    expect(await labels(pool)).toEqual(names);
  } finally { await f.app.close(); await other.app.close(); }
});

test("read-only owner preflight returns canonical saved versions but refuses an unproved or unusable head", async () => {
  const f=await fixture(pool);
  try{
    const a=await f.create("First."), b=await f.create("Middle."), c=await f.create("Last.");
    const query=(from=a.chapter.id,to=c.chapter.id,actor=owner)=>readNamedSnapshotRangeCandidate(pool,actor,f.bookId,from,to);
    let before=await state(pool);
    expect(await query(c.chapter.id,a.chapter.id)).toEqual({
      kind:"candidate",series_id:f.seriesId,book_id:f.bookId,l_seq:String(c.version.l_seq),members:membersFrom(a,b,c),
    });
    expect(await query(a.chapter.id,c.chapter.id,foreign)).toBeNull();
    expect(await query("ch_000000000000",c.chapter.id)).toBeNull();
    expect(await query(a.chapter.id,a.chapter.id)).toEqual({kind:"unavailable",reason:"size"});
    expect(await count()).toBe(0);
    expect(await state(pool)).toEqual(before);
    expect((await f.head(b.chapter.id,b.version.id,"Middle.\r\n")).statusCode).toBe(200);
    before=await state(pool);
    expect(await query()).toEqual({kind:"unavailable",reason:"dirty_draft"});
    expect(await state(pool)).toEqual(before);
    const empty=await f.create("");
    expect(await query(c.chapter.id,empty.chapter.id)).toEqual({kind:"unavailable",reason:"blank_version"});
    const {rows:[unversioned]}=await pool.query("INSERT INTO chapters(book_id,order_key) VALUES($1,'0000010000') RETURNING id",[f.bookId]);
    expect(await query(empty.chapter.id,unversioned.id)).toEqual({kind:"unavailable",reason:"no_version"});
    await pool.query("UPDATE books SET status='released' WHERE id=$1",[f.bookId]);
    expect(await query()).toEqual({kind:"unavailable",reason:"released_book"});
    expect(await count()).toBe(0);
  }finally{await f.app.close();}
});

test("nonempty rollback waits for the concurrent insert then refuses without loss; empty rollback restores exactly", async () => {
  const f=await fixture(pool), writer=await pool.connect(), rollback=await pool.connect();
  let pending:Promise<unknown>|undefined;
  try{
    const a=await f.create("First."),b=await f.create("Last."), applied=await inventory();
    expect(applied).toHaveLength(24);
    expect(applied.at(-1)).toBe(migration);
    await writer.query("BEGIN");
    await insert(writer,f.seriesId,f.bookId,b.version.l_seq,membersFrom(a,b));
    const pid=(await rollback.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    pending=rollback.query(down).then(()=>null,e=>e);
    let waiting=false;
    for(let n=0;n<80&&!waiting;n++){
      waiting=(await pool.query(`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND relation='named_snapshot_ranges'::regclass
        AND mode='AccessExclusiveLock' AND NOT granted) AS waiting`,[pid])).rows[0].waiting;
      if(!waiting)await new Promise(r=>setTimeout(r,10));
    }
    expect(waiting).toBe(true);
    await writer.query("COMMIT");
    await expect(pending).resolves.toMatchObject({code:"P0001",message:"Cannot remove nonempty named_snapshot_ranges"});
    expect(await count()).toBe(1);
    expect(await inventory()).toEqual(applied);
    await pool.query("DELETE FROM named_snapshot_ranges");
    const prior=await state(pool);
    await pool.query(down);
    expect(await inventory()).toEqual(applied.slice(0,-1));
    expect(await runMigrations(pool,migrations)).toEqual([migration]);
    expect(await inventory()).toEqual(applied);
    expect(await state(pool)).toEqual(prior);
  } finally {
    await writer.query("ROLLBACK");writer.release();
    if(pending)await pending;
    rollback.release();await f.app.close();
  }
});
