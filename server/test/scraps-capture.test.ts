import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {afterAll,beforeEach,expect,test} from "vitest";
import {buildApp} from "../src/app.js";
import {runMigrations} from "../src/db/migrate.js";
import {makePool,resetDb} from "./helpers.js";
import {seedRange,protectedState,S,T,owner,foreign} from "./chapter-range-fixtures.js";

const pool = makePool();
const app = buildApp({pool});
const id = (i:number)=>"00000000-0000-4000-8000-"+i.toString(16).padStart(12,"0");
const route=(series=S)=>`/series/${series}/scraps`;
const post=(c:string,i=1, headers=owner, series=S)=>app.inject({method:"POST",url:route(series),headers,payload:{request_id:id(i),content:c}});
const list=(query="",headers=owner,series=S)=>app.inject({method:"GET",url:route(series)+query,headers});
beforeEach(async()=>{await resetDb(pool);await seedRange(pool);});
afterAll(async()=>{await app.close();await resetDb(pool);await pool.end();});

test("concurrent identically stamped captures retain exact Unicode and do not mutate memory or draft",async()=>{
  const before=await protectedState(pool);
  const text="  At midnight 🦋\nCafé.  ";
  const a=await Promise.all([post(text),post(text)]);
  expect(a.map(x=>x.statusCode).sort()).toEqual([200,201]);
  expect(a[0]!.json()).toEqual(a[1]!.json());
  expect(a[0]!.json()).toEqual({id:id(1),content:text,created_at:expect.stringMatching(/\.\d\d\dZ$/),source:"capture",status:"inbox"});
  expect((await post("Different text")).json()).toEqual({error:{
    code:"conflict",message:"Capture request already has different text",details:null,
  }});
  const rows=(await list()).json();
  expect(rows).toEqual({items:[a[0]!.json()],next_before:null});
  expect(await protectedState(pool)).toEqual(before);
});

test("owner before row access; exact writes and nondisclosing foreign row and cursor",async()=>{
  expect((await post("owner")).statusCode).toBe(201);
  expect((await post("foreign",2,foreign,T)).statusCode).toBe(201);
  expect((await list("",foreign)).statusCode).toBe(404);
  expect((await list("?before="+id(2))).statusCode).toBe(404);
  expect((await list("?before="+id(1)+"&before="+id(2))).statusCode).toBe(400);
  expect((await list("?foo=1")).statusCode).toBe(400);
  expect((await post("Different",1,foreign)).statusCode).toBe(404);
  expect((await list("",foreign,T)).json().items).toHaveLength(1);
  for (const payload of [
    {request_id:id(3),content:" "}, {request_id:id(3),content:"x\0y"}, {request_id:id(3),content:"x\ry"},
    {request_id:id(3),content:"\ud800"}, {request_id:id(3),content:"🦋".repeat(3073)},
    {request_id:id(3),content:"text",author:"usr_bb"}, {request_id:id(3)+"\n",content:"text"},
  ]) expect((await app.inject({method:"POST",url:route(),headers:owner,payload})).statusCode).toBe(400);
  expect((await app.inject({method:"POST",url:route()+"?x=1",headers:owner,payload:{request_id:id(3),content:"text"}})).statusCode).toBe(400);
  const read=await list();
  expect(read.headers["cache-control"]).toBe("no-store");
  expect(read.json().items.map((i:{content:string})=>i.content)).toEqual(["owner"]);
});

test("31 plus boundary timestamp ties page exactly in server order",async()=>{
  await pool.query(`INSERT INTO scraps(series_id,id,captured_by,content,created_at)
    SELECT $1, ('00000000-0000-4000-8000-'||lpad(to_hex(s),12,'0'))::uuid,'usr_aa',s::text,'2026-11-01T00:00:00Z'
    FROM generate_series(1,32) s`, [S]);
  const first=(await list()).json();
  expect(first.items).toHaveLength(30);
  expect(first.items[0]?.id).toBe(id(32));
  expect(first.next_before).toBe(id(3));
  const second=(await list("?before="+first.next_before)).json();
  expect(second.items.map((x:{id:string})=>x.id)).toEqual([id(2),id(1)]);
  expect(second.next_before).toBeNull();
});

test("migration rollback preserves previously installed rows and will not remove populated captures",async()=>{
  const down=await readFile(new URL("../db/rollback/0022_scraps_capture.down.sql",import.meta.url),"utf8");
  const directory=fileURLToPath(new URL("../db/migrations",import.meta.url));
  const before=await protectedState(pool);
  await pool.query(down);
  try {
    expect((await pool.query("SELECT to_regclass('scraps') AS relation")).rows).toEqual([{relation:null}]);
    expect(await runMigrations(pool,directory)).toEqual(["0022_scraps_capture.sql"]);
    const r=await post("must remain");
    expect(r.statusCode).toBe(201);
    await expect(pool.query(down)).rejects.toThrow("Cannot remove nonempty scraps");
    expect((await list()).json().items[0]).toEqual(r.json());
    expect(await protectedState(pool)).toEqual(before);
  } finally { await runMigrations(pool,directory); }
});
