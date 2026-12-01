import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import {makePool,resetDb} from "./helpers.js";
import {readOwnedChapterRange} from "../src/corpus/chapter-range-repo.js";
import {A,B,C,D,E,G,H,K,Z,seedRange,protectedState,dto,intercept} from "./chapter-range-fixtures.js";
const pool=makePool();
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);});
afterEach(async()=>{await resetDb(pool);});
afterAll(()=>pool.end());
test("owner-only canonical order, missing, empty and released",async()=>{
  const before=await protectedState(pool);
  const read=(book:string,start:string,end:string,owner="usr_aa")=>readOwnedChapterRange(pool,owner,book,start,end);
  expect(await read(K,B,C)).toEqual({kind:"ok",range:dto(B,C,[B,A,C])});
  expect(await read(K,D,B)).toEqual({kind:"ok",range:dto(B,D,[B,A,C,D])});
  expect(await read(K,B,C,"usr_bb")).toEqual({kind:"book_not_found"});
  for(const [book,end] of [[K,E],[K,G],[Z,A]] as const) expect(await read(book,A,end)).toEqual({kind:"chapter_not_found"});
  expect(await protectedState(pool)).toEqual(before);
  await pool.query("UPDATE books SET status='released' WHERE id=$1",[K]);
  const released=await protectedState(pool);
  expect(await read(K,B,C)).toEqual({kind:"ok",range:dto(B,C,[B,A,C])});
  expect(await protectedState(pool)).toEqual(released);
});
test("owner lookup and membership share the same snapshot",async()=>{
  const before=await protectedState(pool);
  let inserted=false;
  const proxy=intercept(pool,async(sql,run)=>{
    const result=await run();
    if(!inserted&&sql.includes("FROM books AS b")){
      inserted=true;
      await pool.query("INSERT INTO chapters(id,book_id,order_key) VALUES ($1,$2,$3)",[H,K,"0000001500"]);
    }
    return result;
  });
  expect(await readOwnedChapterRange(proxy,"usr_aa",K,B,C)).toEqual({kind:"ok",range:dto(B,C,[B,A,C])});
  expect(inserted).toBe(true);
  expect(await readOwnedChapterRange(pool,"usr_aa",K,B,C)).toEqual({kind:"ok",range:dto(B,C,[B,H,A,C])});
  const after=await protectedState(pool);
  after.chapters=(after.chapters as {row:{id:string}}[]).filter(x=>x.row.id!==H);
  expect(after).toEqual(before);
});
