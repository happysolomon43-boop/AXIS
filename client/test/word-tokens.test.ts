import { expect, test } from "vitest";
import { isWordSpaceUnit, tokenizeWords } from "../src/history/wordTokens";
import { rawV1 } from "./d20Fixtures";

test("AXB-0197 AC1 exact UTF-16 source offsets", () => {
  expect(tokenizeWords(rawV1)).toEqual([
    { text: "#", start: 0, end: 1 }, { text: "Ash", start: 2, end: 5 },
    { text: "Lyra", start: 9, end: 13 }, { text: "waits.", start: 15, end: 21 },
  ]);
});
test("AXB-0197 AC2 fixed 25 units and exact non-W characters", () => {
  const W = [9,10,11,12,13,32,0x85,0xa0,0x1680,0x2000,0x2001,0x2002,0x2003,0x2004,0x2005,0x2006,0x2007,0x2008,0x2009,0x200a,0x2028,0x2029,0x202f,0x205f,0x3000];
  expect(W).toHaveLength(25);
  const actual = [];
  for (let unit = 0; unit <= 0xffff; unit++) if (isWordSpaceUnit(unit)) actual.push(unit);
  expect(actual).toEqual(W);
  for (const unit of W) expect(tokenizeWords("a" + String.fromCharCode(unit) + "b")).toEqual([
    { text: "a", start: 0, end: 1 }, { text: "b", start: 2, end: 3 },
  ]);
  for (const unit of [0x200b,0xfeff,0xad,0x2060,0xd800,0xdc00]) {
    const text = "a" + String.fromCharCode(unit) + "b";
    expect(tokenizeWords(text)).toEqual([{ text, start: 0, end: 3 }]);
  }
  expect(tokenizeWords("")).toEqual([]);
  expect(tokenizeWords(String.fromCharCode(...W))).toEqual([]);
  expect(tokenizeWords("A e\u0301 é 🙂.")).toEqual([
    {text:"A",start:0,end:1},{text:"e\u0301",start:2,end:4},{text:"é",start:5,end:6},{text:"🙂.",start:7,end:10},
  ]);
  const long = "x".repeat(1000000);
  expect(tokenizeWords(long)).toEqual([{ text: long, start: 0, end: 1000000 }]);
  expect(tokenizeWords("x ".repeat(500000))).toHaveLength(500000);
});
