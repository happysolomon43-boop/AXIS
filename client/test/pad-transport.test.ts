import {expect,test,vi} from "vitest";
import {parseScrapPage, postCapture, validCapture} from "../src/pad/transport";
const id="00000000-0000-4000-8000-000000000001";
const row={id,content:"  One 🦋\n  ",created_at:"2026-12-16T12:05:00.000Z",source:"capture",status:"inbox"};
test("validates exact page, content, date, cursor and unique order without trimming",()=>{
  expect(validCapture(row.content)).toBe(true);
  expect(validCapture(" ")).toBe(false);
  expect(validCapture("🦋".repeat(3073))).toBe(false);
  expect(validCapture("\ud800")).toBe(false);
  expect(parseScrapPage({items:[row],next_before:null})).toEqual({items:[row],next_before:null});
  for(const items of [[row,row],[{...row,foo:true}],[{...row,created_at:"2026-02-30T00:00:00.000Z"}],
    [row,{...row,id:"00000000-0000-4000-8000-000000000002"}]]) {
    expect(()=>parseScrapPage({items,next_before:null})).toThrow("unreadable");
  }
  expect(()=>parseScrapPage({items:[row],next_before:id})).toThrow("unreadable");
});
test("one write admits only the exact text and receipt",async()=>{
  vi.stubEnv("VITE_AXIS_USER","usr_aa");
  const f=vi.fn(async()=>new Response(JSON.stringify({...row,content:"wrong"}),{status:201}));
  vi.stubGlobal("fetch",f);
  try {
    await expect(postCapture("ser_000000000001",{id,content:row.content},new AbortController().signal)).rejects.toMatchObject({code:"unreadable"});
    expect(f).toHaveBeenCalledTimes(1);
  } finally {vi.unstubAllGlobals();vi.unstubAllEnvs();}
});
