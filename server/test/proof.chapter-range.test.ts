import {afterAll,afterEach,beforeEach,expect,test} from "vitest";
import {buildApp} from "../src/app.js";
import {makePool,resetDb} from "./helpers.js";
import {A,B,C,owner,path,dto,seedRange,protectedState,intercept} from "./chapter-range-fixtures.js";
const pool=makePool();
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);});
afterEach(async()=>{await resetDb(pool);});
afterAll(()=>pool.end());
test("one interrupted range SELECT rolls back and explicit retry succeeds",async()=>{
  const before=await protectedState(pool);let ownerRead=false,failed=false,rolledBack=false;
  const proxy=intercept(pool,async(sql,run)=>{
    if(sql.startsWith("SELECT id FROM chapters WHERE book_id=")&&!failed){expect(ownerRead).toBe(true);failed=true;throw new Error("Injected isolated read failure");}
    const result=await run();
    if(sql.includes("FROM books AS b"))ownerRead=true;
    if(sql==="ROLLBACK")rolledBack=true;
    return result;
  });
  const app=buildApp({pool:proxy});
  try{
    const response=await app.inject({method:"GET",url:path(),headers:owner});
    expect(response.statusCode).toBe(500);expect(response.json()).toEqual({error:{code:"internal",message:"Internal error",details:null}});
    expect(failed&&rolledBack).toBe(true);expect(await protectedState(pool)).toEqual(before);
    const retry=await app.inject({method:"GET",url:path(),headers:owner});
    expect(retry.statusCode).toBe(200);expect(retry.json()).toEqual(dto(B,C,[B,A,C]));expect(await protectedState(pool)).toEqual(before);
  }finally{await app.close();}
});
