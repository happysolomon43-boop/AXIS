import { serializeBlocks } from "../editor/model";
import { checkParagraphLineage } from "../editor/paragraphLineage";
import type { RevisionChapterListItem, EndRevisionRequest, EndRevisionWritten, EditorDocument, EditorWorkingState, EditorLineageState, ChapterDetail, ChapterRow, ChapterSync, WorkingDraftHead, VersionBlock, VersionRow, WorkingState } from "./types";

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === keys.length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
function matches(value: unknown, pattern: RegExp, length: number): value is string {
  return typeof value === "string" && value.length === length && pattern.test(value);
}
export const versionId = (value: unknown): value is string => matches(value, /^ver_[0-9a-f]{12}$/, 16);
const chapterId = (value: unknown) => matches(value, /^ch_[0-9a-f]{12}$/, 15);
const bookId = (value: unknown) => matches(value, /^bk_[0-9a-f]{12}$/, 15);
const hash = (value: unknown) => matches(value, /^[0-9a-f]{64}$/, 64);
export const uuidV4 = (value: unknown): value is string =>
  matches(value, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 36);
export function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
export const revision = (value: unknown): value is number => integer(value, 0, 2147483647);
function nullableString(value: unknown): boolean { return value === null || typeof value === "string"; }

export function validChapter(value: unknown, expectedChapter: string, expectedBook?: string): value is ChapterRow {
  return exactObject(value, ["id", "book_id", "order_key"]) && chapterId(value.id) && value.id === expectedChapter
    && bookId(value.book_id) && (expectedBook === undefined || value.book_id === expectedBook)
    && matches(value.order_key, /^[0-9]{10}$/, 10);
}

const versionSources = ["draft_edit", "send", "reupload", "restore", "import", "bulk_replace", "checkpoint"] as const;
const sources = new Set<string>(versionSources);
export type VersionSource = typeof versionSources[number];

export function validVersionSource(value: unknown): value is VersionSource {
  return typeof value === "string" && sources.has(value);
}
export function validVersion(value: unknown, expectedChapter: string): value is VersionRow {
  return object(value) && versionId(value.id) && value.chapter_id === expectedChapter && chapterId(value.chapter_id)
    && integer(value.version_no, 1) && integer(value.l_seq, 1) && validVersionSource(value.source)
    && hash(value.text_hash) && hash(value.hints_hash)
    && (value.parent_version === null || (versionId(value.parent_version) && value.parent_version !== value.id));
}

export function validVersionRow(value: unknown, expectedChapter: string): value is VersionRow {
  return exactObject(value, ["id", "chapter_id", "version_no", "source", "text_hash", "hints_hash", "parent_version", "l_seq"])
    && validVersion(value, expectedChapter);
}

function validBlock(value: unknown): value is VersionBlock {
  return object(value) && integer(value.ordinal, 1) &&
    (value.kind === "paragraph" || value.kind === "heading" || value.kind === "scene_break") && typeof value.text === "string";
}
export function orderedBlocks(value: unknown): value is VersionBlock[] {
  if (!Array.isArray(value)) return false;
  let previous = 0;
  for (const block of value) {
    if (!validBlock(block) || block.ordinal <= previous) return false;
    previous = block.ordinal;
  }
  return true;
}
export function validSync(value: unknown): value is ChapterSync {
  if (!exactObject(value, ["state", "same"]) || typeof value.same !== "boolean") return false;
  return (value.state === "draft_only" && !value.same) || (value.state === "in_book" && value.same)
    || (value.state === "edited" && !value.same) || value.state === "being_revised";
}
function scene(value: unknown): boolean {
  return object(value) && integer(value.ordinal, 1) && hash(value.fingerprint) && integer(value.first_block, 1)
    && integer(value.last_block, value.first_block) && nullableString(value.pov_hint) && nullableString(value.location_hint)
    && nullableString(value.time_hint) && typeof value.time_mode === "string"
    && ["linear", "flashback", "skip", "loop"].includes(value.time_mode);
}
function validChapterFields(value: unknown, expectedChapter: string): value is Omit<ChapterDetail, "sync"> {
  return object(value) && validChapter(value.chapter, expectedChapter)
    && (value.version === null || (object(value.version) && typeof value.version.content === "string"
      && validVersion(value.version, expectedChapter)))
    && (value.active_version_id === null || versionId(value.active_version_id))
    && orderedBlocks(value.blocks) && value.blocks.every((b) => "block_uid" in b && matches(b.block_uid, /^b_[0-9a-f]{12}$/, 14) && "hash" in b && hash(b.hash))
    && Array.isArray(value.scenes) && value.scenes.every(scene);
}
export function validChapterDetail(value: unknown, expectedChapter: string): value is ChapterDetail {
  if (!exactObject(value, ["chapter", "version", "active_version_id", "blocks", "scenes", "sync"])
    || !validSync(value.sync) || !validChapterFields(value, expectedChapter)) return false;
  const { version, active_version_id, blocks, scenes } = value;
  const sync = (value as ChapterDetail).sync;
  if (active_version_id === null ? sync.state !== "draft_only" : sync.state === "draft_only") return false;
  if (version === null) return active_version_id === null && blocks.length === 0 && scenes.length === 0;
  if (!exactObject(version, ["id", "chapter_id", "version_no", "source", "text_hash", "hints_hash", "parent_version", "l_seq", "content"])) return false;
  const seen = new Set<string>();
  for (const block of blocks) {
    if (!exactObject(block, ["ordinal", "kind", "text", "block_uid", "hash"]) || seen.has(block.block_uid)) return false;
    seen.add(block.block_uid);
  }
  return scenes.every(s => exactObject(s, ["ordinal", "fingerprint", "first_block", "last_block", "pov_hint", "location_hint", "time_hint", "time_mode"]));
}
function validHead(value: unknown): value is WorkingDraftHead {
  return exactObject(value, ["base_version", "revision", "content", "blocks"])
    && versionId(value.base_version) && integer(value.revision, 1, 2147483647)
    && typeof value.content === "string" && orderedBlocks(value.blocks)
    && value.blocks.every(b => exactObject(b, ["ordinal", "kind", "text", "block_uid"])
      && ("block_uid" in b && (b.block_uid === null || (b.kind === "paragraph" && matches(b.block_uid, /^b_[0-9a-f]{12}$/, 14)))));
}
function paragraphCounts(blocks: readonly VersionBlock[]) {
  const counts = new Map<string, number>();
  for (const b of blocks) if (b.kind === "paragraph") counts.set(b.text, (counts.get(b.text) ?? 0) + 1);
  return counts;
}
export function validWorkingState(value: unknown, expectedChapter: string): value is WorkingState {
  if (!exactObject(value, ["chapter", "version", "active_version_id", "blocks", "scenes", "draft", "sync"])) return false;
  const { draft, sync } = value;
  if (!validSync(sync) || (draft !== null && !validHead(draft)) || !validChapterFields(value, expectedChapter)) return false;
  const { version, blocks, active_version_id, scenes } = value;
  if (active_version_id === null ? sync.state !== "draft_only" : sync.state === "draft_only") return false;
  if (version === null) return draft === null && active_version_id === null && blocks.length === 0 && scenes.length === 0;
  if (!exactObject(version, ["id", "chapter_id", "version_no", "source", "text_hash", "hints_hash", "parent_version", "l_seq", "content"])) return false;
  const byUid = new Map<string, typeof blocks[number]>();
  for (const b of blocks) {
    if (!exactObject(b, ["ordinal", "kind", "text", "block_uid", "hash"]) || byUid.has(b.block_uid)) return false;
    byUid.set(b.block_uid, b);
  }
  if (!scenes.every(s => exactObject(s, ["ordinal", "fingerprint", "first_block", "last_block", "pov_hint", "location_hint", "time_hint", "time_mode"]))) return false;
  if (draft === null) return true;
  if (draft.base_version !== version.id) return false;
  if (draft.content === version.content) {
    return blocks.length === draft.blocks.length && draft.blocks.every((b, i) => {
      const stored = blocks[i]!;
      return b.ordinal === stored.ordinal && b.kind === stored.kind && b.text === stored.text
        && b.block_uid === (b.kind === "paragraph" ? stored.block_uid : null);
    });
  }
  const versionCounts = paragraphCounts(blocks), headCounts = paragraphCounts(draft.blocks), seen = new Set<string>();
  for (const b of draft.blocks) {
    if (b.block_uid === null) continue;
    const stored = byUid.get(b.block_uid);
    if (seen.has(b.block_uid) || !stored || stored.kind !== "paragraph" || stored.text !== b.text
      || versionCounts.get(b.text) !== 1 || headCounts.get(b.text) !== 1) return false;
    seen.add(b.block_uid);
  }
  return true;
}

export function editorParagraphId(value: unknown): value is string {
  return matches(value, /^b_[0-9a-f]{12}$/, 14) ||
    (typeof value === "string" && value.startsWith("dp_") && uuidV4(value.slice(3)));
}

export function validEditorDocument(value: unknown, content: string, segmented: readonly VersionBlock[]): value is EditorDocument {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1_000_000) return false;
  const seen = new Set<string>();
  let length = 0;
  for (const item of value) {
    if (!exactObject(item, ["kind", "text", "paragraph_id"]) ||
        (item.kind !== "paragraph" && item.kind !== "heading" && item.kind !== "scene_break") ||
        typeof item.text !== "string" || /[\u0000\uD800-\uDFFF]/u.test(item.text)) return false;
    for (const _scalar of item.text) if (++length > 1_000_000) return false;
    if (item.kind === "paragraph") {
      if (!editorParagraphId(item.paragraph_id) || seen.has(item.paragraph_id)) return false;
      seen.add(item.paragraph_id);
    } else if (item.paragraph_id !== null) return false;
    if (item.kind === "scene_break" && item.text !== "---" && item.text !== "***" && item.text !== "* * *") return false;
  }
  const document = value as EditorDocument;
  return serializeBlocks(document) === content ||
    (segmented.length === 0 ? document.length === 1 && document[0]!.kind === "paragraph" && document[0]!.text === "" :
      segmented.length === document.length && segmented.every((block, i) => block.kind === document[i]!.kind && block.text === document[i]!.text));
}

export function validEditorWorkingState(value: unknown, expectedChapter: string): value is EditorWorkingState {
  if (!exactObject(value, ["chapter","version","active_version_id","blocks","scenes","draft","sync","editor_document"])) return false;
  const {editor_document, ...legacy} = value;
  return validWorkingState(legacy, expectedChapter) &&
    (editor_document === null || (legacy.draft !== null && validEditorDocument(editor_document, legacy.draft.content, legacy.draft.blocks)));
}

export function validEditorLineageState(value:unknown,expectedChapter:string):value is EditorLineageState {
  if(!exactObject(value,["chapter","version","active_version_id","blocks","scenes","draft","sync","editor_document","paragraph_lineage"]))return false;
  const {paragraph_lineage,...legacy}=value;
  return validEditorWorkingState(legacy,expectedChapter) &&
    (paragraph_lineage===null||(legacy.editor_document!==null&&checkParagraphLineage(paragraph_lineage,legacy.editor_document)));
}

export function validRevisionChapters(value: unknown, expectedBook: string): value is {chapters:RevisionChapterListItem[]} {
  if (!exactObject(value, ["chapters"]) || !Array.isArray(value.chapters)) return false;
  let previous = "";
  const seen = new Set<string>();
  for (const row of value.chapters) {
    if (!exactObject(row, ["id","book_id","order_key","title","word_count","version_id","active_version_id","sync","revision_token"])
      || typeof row.id !== "string" || !validChapter({id:row.id,book_id:row.book_id,order_key:row.order_key},row.id,expectedBook)
      || seen.has(row.id) || !nullableString(row.title) || !integer(row.word_count,0)
      || (row.version_id !== null && !versionId(row.version_id))
      || (row.active_version_id !== null && !versionId(row.active_version_id))
      || !validSync(row.sync) || (row.active_version_id === null) !== (row.sync.state === "draft_only")
      || (row.sync.state === "being_revised" ? !uuidV4(row.revision_token) : row.revision_token !== null)) return false;
    const key = String(row.order_key) + row.id;
    if (key <= previous) return false;
    previous = key;
    seen.add(row.id);
  }
  return true;
}
export function validEndRevision(value:unknown,chapter:string,book:string,body:EndRevisionRequest):value is EndRevisionWritten {
  return exactObject(value,["chapter","active_version_id","sync"])
    && validChapter(value.chapter,chapter,book)
    && versionId(value.active_version_id) && value.active_version_id === body.expected_active_version_id
    && validSync(value.sync) && (value.sync.state === "in_book" || value.sync.state === "edited");
}

export function validChapterRange(value: unknown, expectedBook: string, startId: string, endId: string): value is import("./types").ChapterRange {
  if (!bookId(expectedBook) || !chapterId(startId) || !chapterId(endId) ||
      !exactObject(value, ["scope","chapter_ids"]) ||
      !exactObject(value.scope, ["books","chapters"]) ||
      !Array.isArray(value.scope.books) || value.scope.books.length !== 1 || value.scope.books[0] !== expectedBook ||
      !exactObject(value.scope.chapters, ["from","to"]) ||
      !Array.isArray(value.chapter_ids) || value.chapter_ids.length === 0 ||
      !value.chapter_ids.every(chapterId) || new Set(value.chapter_ids).size !== value.chapter_ids.length) return false;
  const {from,to} = value.scope.chapters;
  return chapterId(from) && chapterId(to) && from === value.chapter_ids[0] &&
    to === value.chapter_ids[value.chapter_ids.length - 1] &&
    ((from === startId && to === endId) || (from === endId && to === startId)) &&
    (startId === endId ? value.chapter_ids.length === 1 : value.chapter_ids.length > 1);
}

export function validBookScope(value: unknown, expectedBook: string): value is import("./types").BookScope {
  return bookId(expectedBook) && exactObject(value, ["scope", "chapter_ids"]) &&
    exactObject(value.scope, ["books"]) && Array.isArray(value.scope.books) &&
    value.scope.books.length === 1 && value.scope.books[0] === expectedBook &&
    Array.isArray(value.chapter_ids) && Array.from(value.chapter_ids).every(chapterId) &&
    new Set(value.chapter_ids).size === value.chapter_ids.length;
}

export function normalizedPartName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length && [...name].length <= 200 && !/[\u0000\r\n\uD800-\uDFFF]/u.test(name) ? name : null;
}

export function validPartCatalogue(value: unknown, expectedBook: string): value is import("./types").PartCatalogue {
  if (!bookId(expectedBook) || !exactObject(value, ["book_id","chapter_ids","token","parts"]) ||
      value.book_id !== expectedBook || !hash(value.token) || !Array.isArray(value.chapter_ids) ||
      !Array.isArray(value.parts)) return false;
  const positions = new Map<string, number>();
  for (const id of value.chapter_ids) {
    if (!chapterId(id) || positions.has(id)) return false;
    positions.set(id, positions.size);
  }
  const partIds = new Set<string>();
  let previousLast = -1;
  for (const part of value.parts) {
    if (!exactObject(part, ["id","name","first_chapter_id","last_chapter_id","collapsed"]) ||
        !matches(part.id, /^part_[0-9a-f]{12}$/, 17) || partIds.has(part.id) ||
        normalizedPartName(part.name) === null || normalizedPartName(part.name) !== part.name ||
        typeof part.collapsed !== "boolean" || !chapterId(part.first_chapter_id) || !chapterId(part.last_chapter_id)) return false;
    const first = positions.get(part.first_chapter_id), last = positions.get(part.last_chapter_id);
    if (first === undefined || last === undefined || first > last || first <= previousLast) return false;
    previousLast = last;
    partIds.add(part.id);
  }
  return true;
}
