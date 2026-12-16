import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { stageImportInventory } from "../src/import/inventory-repo.js";
import { inspectTransferInventory } from "../src/import/inventory-preview.js";
import { findDuplicateClues, mapTransferInventory, type ImportSelection } from "../src/import/inventory-mapping.js";
import { readTransferSource } from "../src/import/transfer-read.js";
import { TransferPackage } from "../src/import/transfer-package.js";
import { K, F, S, T, protectedState, seedRange } from "./chapter-range-fixtures.js";
import { makePool, resetDb } from "./helpers.js";

const pool = makePool();
const owner = "usr_aa";
const fixture = (name: string) => readFileSync(new URL("../../.github/scripts/d35-fixtures/" + name, import.meta.url));
const docx = fixture("tracked-source.docx");
const epub = fixture("spine-source.epub");
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const sel = (delta: Partial<ImportSelection> = {}): ImportSelection => ({
  series_id:S, adapter:"docx", project_kind:"source", project_id:"Lanterns exact", book_id:K, ...delta,
});
const inspect = (selection: unknown = sel(), content: Uint8Array = docx) =>
  inspectTransferInventory(pool, owner, selection, content);
const persisted = async () => ({
  protected: await protectedState(pool),
  runs: (await pool.query("SELECT to_jsonb(r) AS row FROM import_runs r ORDER BY id")).rows,
  items: (await pool.query("SELECT to_jsonb(i) AS row FROM import_items i ORDER BY run_id,ordinal")).rows,
});
const rejected = (reason: string, code: string | null = null) => ({
  status:"refused", reason, parser_code:code,
  counts:{source_items:null,mapped:0,kept_unmapped:0,source_rejections:1},
});
beforeEach(async () => { await resetDb(pool); await seedRange(pool); });
afterAll(async () => { await resetDb(pool); await pool.end(); });

test("real Word receipt preserves both texts and source order with exactly one row per source entry", async () => {
  const before = await persisted();
  const sourceHash = hash(docx);
  const result = await inspect();
  expect(result.status).toBe("mapped");
  if (result.status !== "mapped") throw new Error("unexpected refusal");
  expect(result.admission.source_hash).toBe(sourceHash);
  expect(result.book_id).toBe(K);
  expect(result.document_title).toBeNull();
  expect(result.admission.items.map(i => [i.source_id,i.kind,i.path,i.payload])).toEqual([
    [null,"structure","word/document.xml",{position:0,role:"heading",original:"North Lantern",accepted:null}],
    [null,"manuscript","word/document.xml",{position:1,role:"paragraph",original:"The red light stayed.",accepted:"The blue light stayed."}],
    [null,"structure","word/document.xml",{position:2,role:"heading",original:"South Lantern",accepted:null}],
    [null,"manuscript","word/document.xml",{position:3,role:"paragraph",original:"The café stayed quiet.",accepted:null}],
  ]);
  expect(result.rows).toEqual([
    {ordinal:1,disposition:"mapped",proposed_destination:"document_structure",authority:"none",reason:null},
    {ordinal:2,disposition:"mapped",proposed_destination:"manuscript_block",authority:"draft_only",reason:null},
    {ordinal:3,disposition:"mapped",proposed_destination:"document_structure",authority:"none",reason:null},
    {ordinal:4,disposition:"mapped",proposed_destination:"manuscript_block",authority:"draft_only",reason:null},
  ]);
  expect(result.counts).toEqual({source_items:4,mapped:4,kept_unmapped:0,source_rejections:0});
  expect(result.duplicate_groups).toEqual([]);
  expect(await inspect()).toEqual(result);
  expect(hash(docx)).toBe(sourceHash);
  expect(await persisted()).toEqual(before);
});

test("real EPUB retains raw OPF identifiers, front matter, and every row with an undecided Book", async () => {
  const before = await persisted();
  const a = sel({adapter:"epub",book_id:null,project_kind:"assigned",project_id:"00000000-0000-4000-8000-000000000001"});
  const p = await inspect(a, epub);
  if (p.status !== "mapped") throw new Error("unexpected refusal");
  expect(p.document_title).toBe("Lanterns");
  expect(p.admission.project_id).toBe(a.project_id);
  expect(p.admission.items.map(i => [i.source_id,i.path,i.payload])).toEqual([
    ["title_page_xhtml","EPUB/text/title_page.xhtml",{accepted:null,original:"Lanterns\n2020-01-01",position:0,role:"frontmatter"}],
    ["ch001_xhtml","EPUB/text/ch001.xhtml",{accepted:null,original:"North Lantern\nCafé by the shore.",position:1,role:"chapter"}],
    ["ch002_xhtml","EPUB/text/ch002.xhtml",{accepted:null,original:"South Lantern\nA bell at noon.",position:2,role:"chapter"}],
  ]);
  expect(p.rows.map(x => [x.ordinal,x.disposition,x.proposed_destination,x.authority,x.reason])).toEqual([
    [1,"kept_unmapped","frontmatter_draft","draft_only","book_not_selected"],
    [2,"kept_unmapped","manuscript_chapter","draft_only","book_not_selected"],
    [3,"kept_unmapped","manuscript_chapter","draft_only","book_not_selected"],
  ]);
  expect(p.counts).toEqual({source_items:3,mapped:0,kept_unmapped:3,source_rejections:0});
  expect(await inspect(a,epub)).toEqual(p);
  expect(await persisted()).toEqual(before);
});

test("empty changes-accepted is not absent, same content keeps two separate ordinals", async () => {
  const read = await readTransferSource({format:"docx",bytes:docx});
  if (!read.ok) throw new Error("fixture");
  const one = {...read.items[1]!, acceptedText:"", position:0};
  const two = {...one, id:"p:word/document.xml:1", position:1};
  const three = {...one, id:"p:word/document.xml:2", position:2, acceptedText:null};
  const res = mapTransferInventory(sel(), {...read,items:[one,two,three]});
  const [a,b,c] = res.admission.items;
  expect(a?.payload).toMatchObject({accepted:""});
  expect(c?.payload).toMatchObject({accepted:null});
  expect(a?.fingerprint).toBe(b?.fingerprint);
  expect(b?.fingerprint).not.toBe(c?.fingerprint);
  expect(findDuplicateClues(res.admission.items,[])).toEqual([
    {fingerprint:a?.fingerprint,incoming_ordinals:[1,2],prior:[]},
  ]);
});

test("prior same-scope matches are ordered clues; same filename, other scopes and repetition do not merge", async () => {
  const a = await inspect();
  if (a.status !== "mapped") throw new Error("fixture");
  const item = a.admission.items[1]!;
  const witness = {...item, path:"a/chapter",source_id:null};
  await stageImportInventory(pool,owner,{...a.admission,source_hash:"1".repeat(64),items:[witness,witness,
    {...item, path:"z/chapter",source_id:"source-id"}]});
  await stageImportInventory(pool,owner,{...a.admission,source_hash:"2".repeat(64),items:[witness]});
  await stageImportInventory(pool,owner,{...a.admission,project_id:"lanterns exact",items:[{...witness,path:"ignored/identity"}]});
  await stageImportInventory(pool,owner,{...a.admission,adapter:"epub",items:[{...witness,path:"ignored/adapter"}]});
  await stageImportInventory(pool,"usr_bb",{...a.admission,series_id:T,items:[{...witness,path:"ignored/series"}]});
  const before = await persisted();
  const observed = await inspect();
  if (observed.status !== "mapped") throw new Error("receipt");
  expect(observed.duplicate_groups).toEqual([
    {fingerprint:item.fingerprint,incoming_ordinals:[2],prior:[{source_id:null,path:"a/chapter"},{source_id:"source-id",path:"z/chapter"}]},
  ]);
  expect(observed.admission.items).toEqual(a.admission.items);
  expect(await persisted()).toEqual(before);
});

test("owner and Book are checked before reading; no HTTP route exposes the inspection", async () => {
  const open = vi.spyOn(TransferPackage,"open");
  try {
    expect(await inspectTransferInventory(pool,"usr_bb",sel(),docx)).toEqual(rejected("import_not_found"));
    expect(await inspect(sel({book_id:F}))).toEqual(rejected("import_not_found"));
    expect(await inspect(sel({book_id:"bk_000000000000"}))).toEqual(rejected("import_not_found"));
    expect(await inspect(sel({book_id:K+"\n"}))).toEqual(rejected("import_not_found"));
    expect(await inspect({...sel(),extra:true})).toEqual(rejected("invalid_selection"));
    expect(await inspect(sel({project_id:""}))).toEqual(rejected("invalid_selection"));
    const app = buildApp({pool});
    try {
      expect((await app.inject({method:"POST",url:`/series/${S}/import/inspect`,headers:{"x-axis-user":owner},payload:{}})).statusCode).toBe(404);
    } finally { await app.close(); }
    expect(open).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});

test("rejects unsupported and unreadable sources with no guessed count or partial text", async () => {
  const unsupported = readFileSync(new URL("./fixtures/d36/unsupported-table.docx",import.meta.url));
  const before = await persisted();
  const fh = hash(unsupported);
  expect(await inspect(sel(),unsupported)).toEqual(rejected("source_unsupported","UNSUPPORTED_SOURCE"));
  expect(await inspect(sel(),Buffer.from("private draft cannot be parsed as Word"))).toEqual(rejected("source_rejected","INVALID_PACKAGE"));
  expect(await inspect(sel({adapter:"epub"}),docx)).toEqual(rejected("source_rejected","FORMAT_MISMATCH"));
  expect(hash(unsupported)).toBe(fh);
  expect(await persisted()).toEqual(before);
});

test("bounded prior comparison refuses overflow rather than claiming a complete shortlist", async () => {
  const a = await inspect();
  if (a.status !== "mapped") throw new Error("fixture");
  await pool.query(`
    WITH inserted AS (
      INSERT INTO import_runs (series_id,adapter,project_kind,project_id,source_hash,inventory_sha256)
      SELECT $1,'docx','source',$2,lpad(to_hex(n),64,'0'),repeat('2',64)
      FROM generate_series(1,4097) n RETURNING id,series_id
    )
    INSERT INTO import_items(run_id,series_id,ordinal,source_id,kind,path,fingerprint,labels,links,payload)
    SELECT id,series_id,1,NULL,'manuscript','repeat',$3,'[]','[]','null' FROM inserted`,
    [S,a.admission.project_id,a.admission.items[1]!.fingerprint]);
  const before = await persisted();
  expect(await inspect()).toEqual(rejected("comparison_refused"));
  expect(await persisted()).toEqual(before);
});

test("Break-It Probe: comparison failure leaves all state unchanged and clean retry repeats", async () => {
  const before = await persisted();
  let injected = 0;
  const wrapped = {
    connect: async () => {
      const c = await pool.connect();
      const original = c.query.bind(c);
      return { release: c.release.bind(c),
        query: (async (sql: string, params?: unknown[]) => {
          if (sql.includes("FROM import_items i JOIN import_runs")) {
            injected++;
            throw new Error("isolated D40 read fault");
          }
          return original(sql,params);
        }) as typeof c.query,
      } as PoolClient;
    },
  } as unknown as Pool;
  await expect(inspectTransferInventory(wrapped,owner,sel(),docx)).rejects.toThrow("isolated D40 read fault");
  expect(injected).toBe(1);
  expect(await persisted()).toEqual(before);
  const recovered = await inspect();
  expect(recovered.status).toBe("mapped");
  expect(await inspect()).toEqual(recovered);
  expect(await persisted()).toEqual(before);
});
