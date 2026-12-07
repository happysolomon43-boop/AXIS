import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import {buildApp} from "../src/app.js";
import {makePool,resetDb} from "./helpers.js";
import {A,B,C,D,K,S,owner,seedRange,protectedState,intercept} from "./chapter-range-fixtures.js";
import type {PartCatalogue} from "../src/corpus/binder-groups.js";
const pool=makePool(),path="/books/"+K+"/binder-groups";
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);});
afterEach(async()=>{await resetDb(pool);});
afterAll(()=>pool.end());
const groups=async()=>(await pool.query("SELECT * FROM binder_groups ORDER BY id")).rows;
test("AXB-0247 AC1 real INSERT then one interrupted revision UPDATE rolls back exact complete workspace; explicit same-token retry lands once",async()=>{
  // Include genuine Corpus data and a working head, not just empty table counts.
  const {rows:[version]}=await pool.query("SELECT commit_inputs($1,'corpus',$2,'chapter.version.append',$3::jsonb) AS result",
    [S,"usr_aa",JSON.stringify([{kind:"chapter_version",chapter_id:B,content:"Existing manuscript.",source:"draft_edit",activate:true}])]);
  await pool.query("INSERT INTO chapter_drafts(chapter_id,base_version,content,revision) VALUES($1,$2,'Existing head.',1)",[B,version.result.ids[0]]);
  const before=await protectedState(pool),beforeGroups=await groups();
  expect(beforeGroups).toEqual([]);
  const beforeInventory=(await pool.query("SELECT filename FROM schema_migrations ORDER BY filename")).rows;
  expect(beforeInventory).toHaveLength(20);
  let inserted=false,injections=0,rolledBack=false;
  const trace:string[]=[];
  const proxy=intercept(pool,async(sql,run)=>{
    if(sql.startsWith("UPDATE books SET parts_revision=")&&injections===0){
      expect(inserted).toBe(true);
      injections++;trace.push("revision fault");
      throw new Error("Injected isolated Part revision failure");
    }
    const result=await run();
    if(sql.startsWith("INSERT INTO binder_groups")){inserted=true;trace.push("insert");}
    if(sql==="ROLLBACK"){rolledBack=true;trace.push("rollback");}
    if(sql==="COMMIT")trace.push("commit");
    return result;
  });
  const app=buildApp({pool:proxy});
  try{
    const get=async()=>{
      const response=await app.inject({method:"GET",url:path,headers:owner});
      expect(response.statusCode).toBe(200);expect(response.headers["cache-control"]).toBe("no-store");
      return response.json<PartCatalogue>();
    };
    const prior=await get();
    expect(prior).toEqual({book_id:K,chapter_ids:[B,A,C,D],token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[]});
    const payload={base_token:prior.token,action:"create",name:"Part One",first_chapter_id:B,last_chapter_id:A};
    const submit=()=>app.inject({method:"PUT",url:path,headers:owner,payload});
    const fail=await submit();
    expect(fail.statusCode).toBe(500);expect(fail.headers["cache-control"]).toBe("no-store");
    expect(fail.json()).toEqual({error:{code:"internal",message:"Internal error",details:null}});
    expect(injections).toBe(1);expect(rolledBack).toBe(true);
    expect(trace.slice(-3)).toEqual(["insert","revision fault","rollback"]);
    expect(await groups()).toEqual(beforeGroups);
    expect(await protectedState(pool)).toEqual(before);
    expect(await get()).toEqual(prior);
    const retry=await submit();
    expect(retry.statusCode).toBe(200);expect(retry.headers["cache-control"]).toBe("no-store");
    const landed=retry.json<PartCatalogue>();
    expect(landed).toEqual({...prior,token:expect.stringMatching(/^[0-9a-f]{64}$/),parts:[{id:expect.stringMatching(/^part_[0-9a-f]{12}$/),name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false}]});
    expect(landed.token).not.toBe(prior.token);expect(injections).toBe(1);
    expect(await groups()).toEqual([{...landed.parts[0],series_id:S,book_id:K}]);
    expect(await get()).toEqual(landed);
    const after=await protectedState(pool);
    const books=before.books as {row:Record<string,unknown>}[];
    const nextBooks=after.books as {row:Record<string,unknown>}[];
    expect(nextBooks.find(b=>b.row.id===K)?.row.parts_revision).not.toBe(books.find(b=>b.row.id===K)?.row.parts_revision);
    after.books=nextBooks.map(({row})=>({row:row.id===K?{...row,parts_revision:books.find(b=>b.row.id===K)!.row.parts_revision}:row}));
    expect(after).toEqual(before);
    expect((await pool.query("SELECT filename FROM schema_migrations ORDER BY filename")).rows).toEqual(beforeInventory);
  }finally{await app.close();}
});
