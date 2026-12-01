import { describe, expect, it } from "vitest";
import { resolveChapterRange } from "../src/corpus/chapter-range.js";

const K = "bk_000000000001";
const [A,B,C,D,E,G] = ["a","b","c","d","e","f"].map(x => "ch_00000000000" + x);
const ids = Object.freeze([B,A,C,D]);
const dto = (from: string, to: string, chapter_ids: string[]) => ({ scope: { books: [K], chapters: { from, to } }, chapter_ids });

describe("canonical chapter range", () => {
  it("resolves inclusive canonical order without mutating input", () => {
    expect(resolveChapterRange(K, ids, B,C)).toEqual(dto(B,C,[B,A,C]));
    expect(resolveChapterRange(K, ids, C,B)).toEqual(dto(B,C,[B,A,C]));
    expect(resolveChapterRange(K, ids, A,A)).toEqual(dto(A,A,[A]));
    expect(resolveChapterRange(K, ids, A,D)).toEqual(dto(A,D,[A,C,D]));
    expect(ids).toEqual([B,A,C,D]);
  });
  it("refuses missing or malformed endpoints and rejects corrupt catalogues", () => {
    expect(resolveChapterRange(K, [], A,A)).toBeNull();
    for (const end of [E,G,"ch_000000000099","invalid",A+"\n"]) expect(resolveChapterRange(K, ids,A,end)).toBeNull();
    for (const bad of [[B,B], [A,"invalid"], [A,C+"\n"]]) expect(() => resolveChapterRange(K,bad,A,A)).toThrow("Invalid chapter range catalogue");
    expect(() => resolveChapterRange("invalid",ids,A,A)).toThrow("Invalid chapter range catalogue");
  });
});
