import { afterAll, afterEach, beforeEach, expect, test } from "vitest";
import { makePool, resetDb } from "./helpers.js";
import { A,B,C,D,E,F,G,H,K,K2,S,Z,seedRange,protectedState,intercept } from "./chapter-range-fixtures.js";
import { readOwnedPartCatalogue, changeOwnedPartCatalogue, type PartResult } from "../src/corpus/binder-groups-repo.js";
import type { PartCatalogue, PartChange } from "../src/corpus/binder-groups.js";
import { createChapterWithFirstVersion } from "../src/corpus/repo.js";

const pool = makePool();
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);});
afterEach(async()=>{await resetDb(pool);});
afterAll(()=>pool.end());
const catalogue = (result:PartResult):PartCatalogue => {
  expect(result.kind).toBe("ok");
  if(result.kind!=="ok") throw Error("Expected catalogue");
  return result.catalogue;
};
const read = async (book=K,owner="usr_aa") => catalogue(await readOwnedPartCatalogue(pool,owner,book));
const write = (change:PartChange,book=K,owner="usr_aa")=>changeOwnedPartCatalogue(pool,owner,book,change);
const create=(base_token:string,first_chapter_id=B,last_chapter_id=A,name="Part One"):PartChange=>({base_token,action:"create",name,first_chapter_id,last_chapter_id});
const groups=async()=> (await pool.query("SELECT * FROM binder_groups ORDER BY id")).rows;
async function unchangedExceptRevision(before:Record<string,unknown>,book=K){
  const after=await protectedState(pool);
  const prior=before.books as {row:Record<string,unknown>}[];
  after.books=(after.books as {row:Record<string,unknown>}[]).map(({row})=>({row:row.id===book?{...row,parts_revision:prior.find(old=>old.row.id===book)!.row.parts_revision}:row}));
  expect(after).toEqual(before);
}
function deferred(){let release!:()=>void;const promise=new Promise<void>(resolve=>{release=resolve;});return {promise,release};}
async function observeBlocked(fragment:string) {
  const end=Date.now()+5000;
  do {
    const {rows}=await pool.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND query LIKE $1 AND cardinality(pg_blocking_pids(pid))>0",[fragment]);
    if(rows.length>0)return;
  }while(Date.now()<end);
  throw Error("Expected competing transaction to wait for the Series lock");
}

test("AC1 owner admission is first, canonical order, empty/singleton and planned/released workspace",async()=>{
  const before=await protectedState(pool);
  const base=await read();
  expect(base).toEqual({book_id:K,chapter_ids:[B,A,C,D],parts:[],token:expect.stringMatching(/^[0-9a-f]{64}$/)});
  expect((await read(K2)).chapter_ids).toEqual([E]);
  expect((await read(Z)).chapter_ids).toEqual([]);
  const sqls:string[]=[];
  const proxy=intercept(pool,async(sql,run)=>{sqls.push(sql);return run();});
  expect(await readOwnedPartCatalogue(proxy,"usr_bb",K)).toEqual({kind:"book_not_found"});
  expect(await readOwnedPartCatalogue(proxy,"usr_aa",F)).toEqual({kind:"book_not_found"});
  expect(await changeOwnedPartCatalogue(proxy,"usr_bb",K,create(base.token))).toEqual({kind:"book_not_found"});
  expect(await changeOwnedPartCatalogue(proxy,"usr_aa",F,create(base.token,G,G))).toEqual({kind:"book_not_found"});
  expect(sqls.some(sql=>/parts_revision|binder_groups|FROM chapters/.test(sql))).toBe(false);
  expect(await protectedState(pool)).toEqual(before);
  expect(await groups()).toEqual([]);
  const other=await read(K2);
  expect(catalogue(await write(create(other.token,E,E),K2)).parts[0]).toMatchObject({first_chapter_id:E,last_chapter_id:E});
  for(const status of ["released","planned"]){
    await pool.query("UPDATE books SET status=$1 WHERE id=$2",[status,K]);
    const prior=await protectedState(pool);
    const current=await read();
    const result=catalogue(await write(create(current.token)));
    expect(result.parts).toHaveLength(1);
    await unchangedExceptRevision(prior);
    catalogue(await write({base_token:result.token,action:"ungroup",part_id:result.parts[0]!.id}));
    await unchangedExceptRevision(prior);
  }
});

test("AC2 exact mutations, adjacent ranges, same name, no-op and stale precedence preserve protected state",async()=>{
  const before=await protectedState(pool);
  const initial=await read();
  const original=create(initial.token);
  const one=catalogue(await write(original));
  const p1=one.parts[0]!;
  expect(p1).toMatchObject({name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false});
  expect(one.token).not.toBe(initial.token);
  await unchangedExceptRevision(before);
  const two=catalogue(await write(create(one.token,C,D,"Part Two")));
  const p2=two.parts[1]!;
  expect(two.parts).toEqual([p1,{id:p2.id,name:"Part Two",first_chapter_id:C,last_chapter_id:D,collapsed:false}]);
  expect(two.token).not.toBe(one.token);
  expect(await write(original)).toEqual({kind:"conflict",reason:"catalogue_changed"});
  expect(await write(create(two.token,A,C))).toEqual({kind:"conflict",reason:"overlap"});
  expect(await write(create(two.token,A,B))).toEqual({kind:"conflict",reason:"invalid_bounds"});
  expect(await write(create(two.token,E,E))).toEqual({kind:"chapter_not_found"});
  expect(await write({base_token:two.token,action:"ungroup",part_id:"part_000000000099"})).toEqual({kind:"part_not_found"});
  const noopBefore=await protectedState(pool);
  expect(catalogue(await write({base_token:two.token,action:"rename",part_id:p1.id,name:p1.name}))).toEqual(two);
  expect(catalogue(await write({base_token:two.token,action:"set_collapsed",part_id:p1.id,collapsed:false}))).toEqual(two);
  expect(await protectedState(pool)).toEqual(noopBefore);
  const collapsed=catalogue(await write({base_token:two.token,action:"set_collapsed",part_id:p1.id,collapsed:true}));
  expect(collapsed.parts).toEqual([{...p1,collapsed:true},p2]);
  expect(collapsed.token).not.toBe(two.token);
  const renamed=catalogue(await write({base_token:collapsed.token,action:"rename",part_id:p1.id,name:"Opening"}));
  expect(renamed.parts).toEqual([{...p1,collapsed:true,name:"Opening"},p2]);
  expect(renamed.token).not.toBe(collapsed.token);
  const sameName=catalogue(await write({base_token:renamed.token,action:"rename",part_id:p1.id,name:p2.name}));
  expect(sameName.parts.map(p=>p.name)).toEqual([p2.name,p2.name]);
  const ungrouped=catalogue(await write({base_token:sameName.token,action:"ungroup",part_id:p1.id}));
  expect(ungrouped.parts).toEqual([p2]);
  expect(ungrouped.chapter_ids).toEqual([B,A,C,D]);
  expect(ungrouped.token).not.toBe(sameName.token);
  expect(await groups()).toEqual([{...p2,series_id:S,book_id:K}]);
  await unchangedExceptRevision(before);
});

test("AC3 two genuine transactions with one base token serialize",async()=>{
  const initial=await read(), before=await protectedState(pool);
  const locked=deferred(), resume=deferred();
  const proxy=intercept(pool,async(sql,run)=>{
    const result=await run();
    if(sql.includes("FOR NO KEY UPDATE OF s")){locked.release();await resume.promise;}
    return result;
  });
  const first=changeOwnedPartCatalogue(proxy,"usr_aa",K,create(initial.token));
  let second:Promise<PartResult>|undefined;
  try {
    await locked.promise;
    second=write(create(initial.token,C,D));
    await observeBlocked("%FOR NO KEY UPDATE OF s%");
  }finally{resume.release();}
  const result=catalogue(await first);
  expect(await second).toEqual({kind:"conflict",reason:"catalogue_changed"});
  expect(await read()).toEqual(result);
  expect(result.parts).toHaveLength(1);
  await unchangedExceptRevision(before);
});

test("AC3 real commit_inputs append waits for the same Series lock and changes membership token only after commit",async()=>{
  const initial=await read(), locked=deferred(), resume=deferred();
  // Deterministic isolated fixture identity; the normal append path still allocates it via the chapter column default.
  await pool.query("ALTER TABLE chapters ALTER COLUMN id SET DEFAULT '"+H+"'");
  const proxy=intercept(pool,async(sql,run)=>{
    const result=await run();
    if(sql.includes("FOR NO KEY UPDATE OF s")){locked.release();await resume.promise;}
    return result;
  });
  const first=changeOwnedPartCatalogue(proxy,"usr_aa",K,create(initial.token));
  let append:ReturnType<typeof createChapterWithFirstVersion>|undefined;
  try {
    try {
      await locked.promise;
      append=createChapterWithFirstVersion(pool,"usr_aa",{id:K,series_id:S},"New chapter.","draft_edit");
      await observeBlocked("SELECT commit_inputs%");
    }finally{resume.release();}
    const result=catalogue(await first);
    expect(result.chapter_ids).toEqual([B,A,C,D]);
    const added=await append;
    expect(added?.chapter.id).toBe(H);
    const later=await read();
    expect(later.chapter_ids).toEqual([B,A,C,D,H]);
    expect(later.parts).toEqual(result.parts);
    expect(later.token).not.toBe(result.token);
  }finally{
    await Promise.allSettled([first,...(append?[append]:[])]);
    await pool.query("ALTER TABLE chapters ALTER COLUMN id SET DEFAULT ('ch_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))");
  }
});

test("AC4 repeatable read owner snapshot cannot mix concurrent grouping revision and rows",async()=>{
  const initial=await read();
  let committed:PartCatalogue|undefined;
  const proxy=intercept(pool,async(sql,run)=>{
    const result=await run();
    if(sql.includes("FROM books AS b")) committed=catalogue(await write(create(initial.token)));
    return result;
  });
  expect(catalogue(await readOwnedPartCatalogue(proxy,"usr_aa",K))).toEqual(initial);
  expect(committed).toBeDefined();
  expect(await read()).toEqual(committed);
});
