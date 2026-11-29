import { expect, test } from "vitest";
import { getChapter } from "../src/api/endpoints";
import type { ChapterDetail, ChapterSync } from "../src/api/types";
import { chapterA, chapterPath, detailText, b, reply } from "./d06.fixtures";
import { mockApi } from "./helpers";

const pairs:ChapterSync[]=[{state:"draft_only",same:false},{state:"in_book",same:true},{state:"edited",same:false},{state:"being_revised",same:true},{state:"being_revised",same:false}];
const valid=(sync:ChapterSync):ChapterDetail=>({...detailText,active_version_id:sync.state==="draft_only"?null:b,sync});

test.each(pairs)("AXB-0189 AC1: preserves served sync $state/$same",async sync=>{
  const fixture=valid(sync);
  const {calls}=mockApi([{method:"GET",path:chapterPath,reply:reply(fixture)}]);
  expect(await getChapter(chapterA.id)).toEqual(fixture);
  expect(calls).toHaveLength(1);
});
test("valid no-version chapter is decoded without a fallback read",async()=>{
  const fixture={...valid(pairs[0]!),version:null,blocks:[],scenes:[]};
  const {calls}=mockApi([{method:"GET",path:chapterPath,reply:reply(fixture)}]);
  expect(await getChapter(chapterA.id,200)).toEqual(fixture);
  expect(calls).toHaveLength(1);
});
const good=valid(pairs[1]!);
const {sync: _omitted,...missing}=good;
const bad:unknown[]=[
  missing,{...good,sync:null},{...good,sync:{...good.sync,extra:true}},
  {...good,sync:{state:"in_book",same:false}},{...good,sync:{state:"edited",same:true}},
  {...good,sync:{state:"draft_only",same:true}},{...good,sync:{state:"unknown",same:false}},
  {...good,sync:{state:"being_revised",same:"true"}},{...good,active_version_id:null},
  {...good,sync:{state:"draft_only",same:false}},
  {...good,chapter:{...good.chapter,id:"ch_00000000000b"}},
  {...good,version:{...good.version!,chapter_id:"ch_00000000000b"}},
  {...good,version:null},{...good,blocks:[{...good.blocks[0],hash:"bad"}]},
  {...good,scenes:[{...good.scenes[0],time_mode:"bad"}]},
  {...good,extra:true},
  {...good,version:{...good.version!,extra:true}},
  {...good,blocks:[{...good.blocks[0],extra:true}]},
  {...good,scenes:[{...good.scenes[0],extra:true}]},
];
test.each(bad.map((value,i)=>({value,i})))("AXB-0189 AC2: rejects malformed detail $i",async({value})=>{
  const {calls}=mockApi([{method:"GET",path:chapterPath,reply:reply(value)}]);
  await expect(getChapter(chapterA.id)).rejects.toMatchObject({status:200,code:"unreadable",details:null});
  expect(calls).toHaveLength(1);
});
test("admission is 200 only; HTTP/network failures and encoding remain unchanged",async()=>{
  const {calls}=mockApi([
    {method:"GET",path:chapterPath,reply:reply(good,201)},
    {method:"GET",path:"/api/chapters/a%2Fb",reply:reply({error:{code:"not_found",message:"Chapter not found",details:null}},404)},
    {method:"GET",path:chapterPath,reply:"network"},
  ]);
  await expect(getChapter(chapterA.id)).rejects.toMatchObject({status:201,code:"unreadable"});
  await expect(getChapter("a/b")).rejects.toMatchObject({status:404,code:"not_found",details:null});
  await expect(getChapter(chapterA.id)).rejects.toMatchObject({status:0,code:"network"});
  expect(calls.map(x=>x.path)).toEqual([chapterPath,"/api/chapters/a%2Fb",chapterPath]);
});
