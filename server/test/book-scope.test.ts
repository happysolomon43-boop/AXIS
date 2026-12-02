import {expect,test} from "vitest";
import {resolveBookScope} from "../src/corpus/book-scope.js";
import {A,B,C,D,E,K,K2,Z} from "./chapter-range-fixtures.js";
test("whole Book grammar, exact order, empty and singleton, independent arrays",()=>{
  const ids=[B,A,C,D];
  const scope=resolveBookScope(K,ids);
  expect(scope).toEqual({scope:{books:[K]},chapter_ids:ids});
  scope.chapter_ids.pop();scope.scope.books[0]=K2;
  expect(ids).toEqual([B,A,C,D]);
  expect(resolveBookScope(K2,[E])).toEqual({scope:{books:[K2]},chapter_ids:[E]});
  expect(resolveBookScope(Z,[])).toEqual({scope:{books:[Z]},chapter_ids:[]});
  expect(resolveBookScope(K,[A])).toEqual({scope:{books:[K]},chapter_ids:[A]});
});
test("malformed or duplicate catalogue fails closed",()=>{
  for(const [book,ids] of [["bad",[A]],[K,["bad"]],[K,[A,A]],[K,Array<string>(1)]] as const)
    expect(()=>resolveBookScope(book,ids)).toThrowError(new Error("Invalid book scope catalogue"));
});
