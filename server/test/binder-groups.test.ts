import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { buildPartCatalogue, planPartChange, validatePartChange, type PartRow, type PartChange } from "../src/corpus/binder-groups.js";
import { A,B,C,D,E,K,K2,Z } from "./chapter-range-fixtures.js";

const revision = "00000000-0000-4000-8000-000000000001";
const ids = Object.freeze([B,A,C,D]);
const p1 = Object.freeze({id:"part_000000000001",name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false});
const p2 = Object.freeze({id:"part_000000000002",name:"Part Two",first_chapter_id:C,last_chapter_id:D,collapsed:true});
const build = (rows: readonly PartRow[] = []) => buildPartCatalogue(K,revision,ids,rows);
const make = (base_token:string,first_chapter_id:string,last_chapter_id:string,name="Part One"):PartChange =>
  ({base_token,action:"create",first_chapter_id,last_chapter_id,name});
const rejectCatalogue = (rows: readonly PartRow[], ordered:readonly string[]=ids) =>
  expect(()=>buildPartCatalogue(K,revision,ordered,rows)).toThrow("Invalid Part catalogue");

test("AC1 builds fresh sorted inclusive nonoverlapping catalogue and deterministic private token",()=>{
  const input = Object.freeze([p2,p1]);
  const catalogue = build(input);
  expect(catalogue).toEqual({book_id:K,chapter_ids:[B,A,C,D],token:createHash("sha256").update(JSON.stringify([revision,ids]),"utf8").digest("hex"),parts:[p1,p2]});
  expect(catalogue.chapter_ids).not.toBe(ids);
  expect(catalogue.parts[0]).not.toBe(p1);
  expect(input).toEqual([p2,p1]);
  expect(build([p1,p2])).toEqual(catalogue);
});
test("AC1 canonical bounds, overlaps, duplicates, missing and singleton known answers",()=>{
  const empty=build(), one=build([p1]), two=build([p1,p2]);
  expect(planPartChange(empty,make(empty.token,B,A))).toEqual({kind:"apply",change:make(empty.token,B,A)});
  expect(planPartChange(one,make(one.token,C,D))).toEqual({kind:"apply",change:make(one.token,C,D)});
  expect(planPartChange(two,make(two.token,A,C))).toEqual({kind:"conflict",reason:"overlap"});
  expect(planPartChange(two,make(two.token,A,B))).toEqual({kind:"conflict",reason:"invalid_bounds"});
  expect(planPartChange(two,make(two.token,E,E))).toEqual({kind:"chapter_not_found"});
  const singleton=buildPartCatalogue(K2,revision,[E],[]);
  expect(planPartChange(singleton,make(singleton.token,E,E))).toEqual({kind:"apply",change:make(singleton.token,E,E)});
  expect(buildPartCatalogue(Z,revision,[],[]).parts).toEqual([]);
  expect(build([{...p1,name:p2.name},p2]).parts).toHaveLength(2);
  for(const rows of [[p1,{...p2,id:p1.id}],[p1,{...p2,first_chapter_id:A}],[{...p1,first_chapter_id:A,last_chapter_id:B}],[{...p1,last_chapter_id:E}],[{...p1,name:" untrimmed"}],[{...p1,name:"\ud800"}],[{...p1,id:p1.id+"\n"}],[{...p1,collapsed:null as unknown as boolean}],[{...p1,extra:true}]]) rejectCatalogue(rows);
  rejectCatalogue([], [B,B]);
  rejectCatalogue([], [B,"invalid"]);
  expect(()=>buildPartCatalogue("bad",revision,ids,[])).toThrow("Invalid Part catalogue");
  expect(()=>buildPartCatalogue(K,revision+"\n",ids,[])).toThrow("Invalid Part catalogue");
  expect(()=>buildPartCatalogue(K,"00000000-0000-0000-0000-000000000000",ids,[])).toThrow("Invalid Part catalogue");
  expect(buildPartCatalogue(K,"00000000-0000-4000-8000-000000000002",ids,[]).token).not.toBe(empty.token);
  expect(buildPartCatalogue(K,revision,[...ids,E],[]).token).not.toBe(empty.token);
});
test("AC2 exact union validation, normalization, first error and immutable input",()=>{
  const token=build().token;
  const create=make(token,B,A,"  Part One  ");
  expect(validatePartChange(create)).toEqual({kind:"ok",change:make(token,B,A)});
  expect(create).toEqual(make(token,B,A,"  Part One  "));
  const nameError="must be 1 to 200 characters on one line and must not contain NUL or unpaired surrogates";
  const exact="must be an exact Part change object";
  const action="must be create, rename, set_collapsed or ungroup";
  const invalid=(value:unknown,path:string,message:string)=>expect(validatePartChange(value)).toEqual({kind:"invalid",error:{path,message}});
  for(const value of [null,[],42,"create"]) invalid(value,"",exact);
  for(const value of [{},{action:null},{action:"delete",base_token:token}]) invalid(value,"/action",action);
  invalid({...create,extra:1},"",exact);
  invalid({action:"create",base_token:token},"",exact);
  invalid({...create,base_token:token+"\n",name:null},"/base_token","must be a Part catalogue token");
  for(const name of ["","  ","a\nb","a\rb","a\0b","\ud800","\udc00","😀".repeat(201),null]) invalid({...create,name},"/name",nameError);
  expect(validatePartChange({...create,name:"😀".repeat(200)}).kind).toBe("ok");
  invalid({...create,first_chapter_id:B+"\n",last_chapter_id:"invalid"},"/first_chapter_id","must be a chapter ID");
  invalid({...create,last_chapter_id:"invalid"},"/last_chapter_id","must be a chapter ID");
  invalid({base_token:token,action:"rename",part_id:p1.id+"\n",name:null},"/part_id","must be a Part ID");
  invalid({base_token:token,action:"set_collapsed",part_id:p1.id,collapsed:0},"/collapsed","must be a boolean");
  expect(validatePartChange({base_token:token,action:"rename",part_id:p1.id,name:" Opening "})).toEqual({kind:"ok",change:{base_token:token,action:"rename",part_id:p1.id,name:"Opening"}});
  for(const change of [{base_token:token,action:"set_collapsed",part_id:p1.id,collapsed:true},{base_token:token,action:"ungroup",part_id:p1.id}]) expect(validatePartChange(change)).toEqual({kind:"ok",change});
});
test("AC2 stale token wins, exact no-op and missing identity precede effective mutation",()=>{
  const catalogue=build([p1]);
  const base_token=catalogue.token, part_id=p1.id;
  const rename:PartChange={base_token,part_id,action:"rename",name:p1.name};
  const collapse:PartChange={base_token,part_id,action:"set_collapsed",collapsed:false};
  const ungroup:PartChange={base_token,part_id,action:"ungroup"};
  expect(planPartChange(catalogue,rename)).toEqual({kind:"no_change"});
  expect(planPartChange(catalogue,collapse)).toEqual({kind:"no_change"});
  for(const change of [{...rename,name:"Opening"},{...collapse,collapsed:true},ungroup]) expect(planPartChange(catalogue,change)).toEqual({kind:"apply",change});
  for(const change of [rename,collapse,ungroup]) expect(planPartChange(catalogue,{...change,part_id:p2.id})).toEqual({kind:"part_not_found"});
  expect(planPartChange(catalogue,make("f".repeat(64),E,E))).toEqual({kind:"conflict",reason:"catalogue_changed"});
  expect(planPartChange(catalogue,{...rename,part_id:p2.id,base_token:"f".repeat(64)})).toEqual({kind:"conflict",reason:"catalogue_changed"});
  expect(catalogue.parts).toEqual([p1]);
});
