import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readTransferSource } from "../src/import/transfer-read.js";
import { TransferPackage } from "../src/import/transfer-package.js";

const fixture = (name: string) => readFileSync(new URL(
  "../../.github/scripts/d35-fixtures/" + name, import.meta.url
));
const docx = fixture("tracked-source.docx");
const epub = fixture("spine-source.epub");
const digest = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");

describe("D36 deterministic offline transfer read", () => {
  it("returns exact Word paragraph identity and preserves both visible revision texts", async () => {
    expect(await readTransferSource({ format: "docx", bytes: docx })).toEqual({
      ok: true, source: { format: "docx", sha256: digest(docx) },
      documentTitle: null, unsupported: [],
      items: [
        { id: "p:word/document.xml:0", partPath: "word/document.xml", position: 0,
          role: "heading", text: "North Lantern", acceptedText: null },
        { id: "p:word/document.xml:1", partPath: "word/document.xml", position: 1,
          role: "paragraph", text: "The red light stayed.", acceptedText: "The blue light stayed." },
        { id: "p:word/document.xml:2", partPath: "word/document.xml", position: 2,
          role: "heading", text: "South Lantern", acceptedText: null },
        { id: "p:word/document.xml:3", partPath: "word/document.xml", position: 3,
          role: "paragraph", text: "The café stayed quiet.", acceptedText: null },
      ]
    });
  });

  it("keeps the native EPUB spine ids, frontmatter distinction and exact Unicode", async () => {
    const result = await readTransferSource({ format: "epub", bytes: epub });
    expect(result).toEqual({
      ok: true, source: { format: "epub", sha256: digest(epub) },
      documentTitle: "Lanterns", unsupported: [],
      items: [
        { id: "spine:title_page_xhtml", partPath: "EPUB/text/title_page.xhtml", position: 0,
          role: "frontmatter", text: "Lanterns\n2020-01-01", acceptedText: null },
        { id: "spine:ch001_xhtml", partPath: "EPUB/text/ch001.xhtml", position: 1,
          role: "chapter", text: "North Lantern\nCafé by the shore.", acceptedText: null },
        { id: "spine:ch002_xhtml", partPath: "EPUB/text/ch002.xhtml", position: 2,
          role: "chapter", text: "South Lantern\nA bell at noon.", acceptedText: null },
      ]
    });
  });

  it("refuses a mismatched declared format before reading a member, leaving origin bytes unchanged", async () => {
    const read = vi.spyOn(TransferPackage.prototype, "read");
    const prior = digest(docx);
    try {
      expect(await readTransferSource({ format: "epub", bytes: docx }))
        .toEqual({ ok: false, code: "FORMAT_MISMATCH" });
      expect(read).not.toHaveBeenCalled();
      expect(digest(docx)).toBe(prior);
    } finally { read.mockRestore(); }
  });

  it("rejects missing input and oversized buffer before archive opening", async () => {
    const open = vi.spyOn(TransferPackage, "open");
    try {
      expect(await readTransferSource({ format: "docx", bytes: new Uint8Array() }))
        .toEqual({ ok: false, code: "INVALID_INPUT" });
      expect(await readTransferSource({ format: "docx", bytes: new Uint8Array(8_388_609) }))
        .toEqual({ ok: false, code: "LIMIT_EXCEEDED" });
      expect(open).not.toHaveBeenCalled();
    } finally { open.mockRestore(); }
  });

  it("turns unrelated bytes into a fixed safe error, with no result text", async () => {
    expect(await readTransferSource({ format: "docx", bytes: Buffer.from("This is not a package.") }))
      .toEqual({ ok: false, code: "INVALID_PACKAGE" });
  });

  it("refuses unsupported Word table content atomically after otherwise readable text", async () => {
    const bytes = readFileSync(new URL("./fixtures/d36/unsupported-table.docx", import.meta.url));
    const hash = digest(bytes);
    expect(await readTransferSource({ format: "docx", bytes })).toEqual({ ok: false, code: "UNSUPPORTED_SOURCE" });
    expect(digest(bytes)).toEqual(hash);
  });

  it("returns one fixed invalid-package error for incomplete XML", async () => {
    const bytes = readFileSync(new URL("./fixtures/d36/truncated-xml.docx", import.meta.url));
    expect(await readTransferSource({ format: "docx", bytes })).toEqual({ ok: false, code: "INVALID_PACKAGE" });
  });

  it("takes an immutable admitted copy and repeats with identical values", async () => {
    const caller = Uint8Array.from(docx);
    const pending = readTransferSource({ format: "docx", bytes: caller });
    caller.fill(0);
    const a = await pending;
    const b = await readTransferSource({ format: "docx", bytes: docx });
    expect(a.ok).toBe(true);
    expect(a).toEqual(b);
    expect(a === b).toBe(false);
  });
});
