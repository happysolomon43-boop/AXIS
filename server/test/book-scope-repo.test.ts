import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import {makePool,resetDb} from "./helpers.js";
import {readOwnedBookScope} from "../src/corpus/book-scope-repo.js";
import {A,B,C,D,E,F,H,K,K2,Z,seedRange,protectedState,intercept} from "./chapter-range-fixtures.js";
import {buildApp} from "../src/app.js";
const pool=makePool();
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);});
afterEach(async()=>{await resetDb(pool);});
afterAll(()=>pool.end());
const ok=(book:string,chapter_ids:string[])=>({kind:"ok",selection:{scope:{books:[book]},chapter_ids}});
test("owner-first, exact order, empty, foreign, planned and released",async()=>{
  const before=await protectedState(pool);
  expect(await readOwnedBookScope(pool,"usr_aa",K)).toEqual(ok(K,[B,A,C,D]));
  expect(await readOwnedBookScope(pool,"usr_aa",K2)).toEqual(ok(K2,[E]));
  expect(await readOwnedBookScope(pool,"usr_aa",Z)).toEqual(ok(Z,[]));
  let members=0;
  const proxy=intercept(pool,async(sql,run)=>{if(sql.startsWith("SELECT id FROM chapters WHERE book_id="))members++;return run();});
  expect(await readOwnedBookScope(proxy,"usr_bb",K)).toEqual({kind:"book_not_found"});
  expect(await readOwnedBookScope(proxy,"usr_aa",F)).toEqual({kind:"book_not_found"});
  expect(await readOwnedBookScope(proxy,"usr_aa","bk_000000000099")).toEqual({kind:"book_not_found"});
  expect(members).toBe(0);expect(await protectedState(pool)).toEqual(before);
  for(const status of ["released","planned"]){
    await pool.query("UPDATE books SET status=$1 WHERE id=$2",[status,K]);
    const changed=await protectedState(pool);
    expect(await readOwnedBookScope(pool,"usr_aa",K)).toEqual(ok(K,[B,A,C,D]));
    expect(await protectedState(pool)).toEqual(changed);
  }
});
test("versioned chapter included without status or version filtering",async()=>{
  const app=buildApp({pool});
  try{
    const made=await app.inject({method:"POST",url:`/books/${Z}/chapters`,headers:{"x-axis-user":"usr_aa"},payload:{content:"Existing text."}});
    expect(made.statusCode).toBe(201);
    const before=await protectedState(pool);
    expect(await readOwnedBookScope(pool,"usr_aa",Z)).toEqual(ok(Z,[made.json().chapter.id]));
    expect(await protectedState(pool)).toEqual(before);
  }finally{await app.close();}
});
test("owner snapshot does not see concurrent committed H insertion",async()=>{
  const before=await protectedState(pool);let inserted=false;
  const proxy=intercept(pool,async(sql,run)=>{
    const result=await run();
    if(!inserted&&sql.includes("FROM books AS b")){
      inserted=true;
      await pool.query("INSERT INTO chapters(id,book_id,order_key) VALUES ($1,$2,$3)",[H,K,"0000001500"]);
    }
    return result;
  });
  expect(await readOwnedBookScope(proxy,"usr_aa",K)).toEqual(ok(K,[B,A,C,D]));
  expect(inserted).toBe(true);
  expect(await readOwnedBookScope(pool,"usr_aa",K)).toEqual(ok(K,[B,H,A,C,D]));
  const after=await protectedState(pool);
  after.chapters=(after.chapters as {row:{id:string}}[]).filter(x=>x.row.id!==H);
  expect(after).toEqual(before);
});
