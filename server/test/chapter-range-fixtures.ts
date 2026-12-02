import type { Pool, PoolClient } from "pg";
export const S="ser_000000000001", T="ser_000000000002";
export const K="bk_000000000001", K2="bk_000000000002", F="bk_000000000003", Z="bk_000000000004";
export const A="ch_00000000000a", B="ch_00000000000b", C="ch_00000000000c", D="ch_00000000000d", E="ch_00000000000e", G="ch_00000000000f", H="ch_000000000010";
export const owner={"x-axis-user":"usr_aa"}, foreign={"x-axis-user":"usr_bb"};
export const dto=(from:string,to:string,chapter_ids:string[],book=K)=>({scope:{books:[book],chapters:{from,to}},chapter_ids});
export const path=(book=K,start=B,end=C)=>`/books/${book}/chapter-range?start_chapter_id=${encodeURIComponent(start)}&end_chapter_id=${encodeURIComponent(end)}`;
export async function seedRange(pool:Pool) {
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO series(id,owner_id,title) VALUES ($1,'usr_aa','S'),($2,'usr_bb','T')",[S,T]);
    for(const [id,series,title,ordinal,author] of [[K,S,"K",1,"usr_aa"],[K2,S,"K2",2,"usr_aa"],[F,T,"F",1,"usr_bb"],[Z,S,"Z",3,"usr_aa"]])
      await client.query("INSERT INTO books(id,series_id,title,ordinal,author_id) VALUES ($1,$2,$3,$4,$5)",[id,series,title,ordinal,author]);
    for(const [id,book,key] of [[D,K,"0000003000"],[C,K,"0000002000"],[A,K,"0000002000"],[B,K,"0000001000"],[E,K2,"0000001000"],[G,F,"0000001000"]])
      await client.query("INSERT INTO chapters(id,book_id,order_key) VALUES ($1,$2,$3)",[id,book,key]);
    await client.query("COMMIT");
  } catch(e) { await client.query("ROLLBACK"); throw e; } finally {client.release();}
}
const tables=["series","books","chapters","ledger","chapter_versions","chapter_active","blocks","scenes","chapter_drafts","chapter_pullbacks","named_cuts","snapshot_capture_requests","snapshot_label_lifecycles","chapter_write_receipts"];
export async function protectedState(pool:Pool) {
  const result:Record<string,unknown>={};
  for(const table of tables) result[table]=(await pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text COLLATE "C" ASC`)).rows;
  return result;
}
export function intercept(pool:Pool, hook:(sql:string, run:()=>Promise<unknown>)=>Promise<unknown>):Pool {
  return new Proxy(pool,{get(target,key) {
    if(key==="connect") return async()=> {
      const client=await target.connect();
      return new Proxy(client,{get(c,k) {
        if(k==="query") return (...args:unknown[])=>hook(String(args[0]),()=>Reflect.apply(c.query,c,args));
        const value=Reflect.get(c,k);return typeof value==="function"?value.bind(c):value;
      }}) as PoolClient;
    };
    const value=Reflect.get(target,key);return typeof value==="function"?value.bind(target):value;
  }});
}
