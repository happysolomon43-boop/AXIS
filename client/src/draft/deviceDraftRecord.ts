import { editorDraftBody, EDITOR_DRAFT_BODY_LIMIT, validStoredContent } from "../api/endpoints";
import { exactObject, integer, revision, uuidV4, validChapter, validEditorDocument, versionId } from "../api/validation";
import type { EditorLineageState, VersionBlock } from "../api/types";
import { readServiceOrigin } from "../api/serviceOrigin";
import { getUserId } from "../identity";
import { checkParagraphLineage } from "../editor/paragraphLineage";

export type DeviceDraftScope = [endpoint: string, actor: string, book: string, chapter: string];
export type DeviceDraftRecord = {
  schema: 1;
  key: [...DeviceDraftScope, episode: string];
  scope: DeviceDraftScope;
  episode: string;
  sequence: number;
  keptAt: number;
  body: string;
};

const trim = (s: string) => s.replace(/^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/gu, "");
const sameTuple = (a: unknown, b: readonly string[]) =>
  Array.isArray(a) && a.length === b.length && b.every((item, index) => a[index] === item);

// Mirror the established axis_segment line/whitespace rules only for validating
// preserved legacy raw input. Never rewrite the original saved string.
function segmented(content: string): VersionBlock[] {
  const blocks: VersionBlock[] = [];
  const lines: string[] = [];
  const add = (kind: VersionBlock["kind"], text: string) =>
    blocks.push({ kind, text, ordinal: blocks.length + 1 });
  const drain = () => { if (lines.length) add("paragraph", trim(lines.splice(0).join("\n"))); };
  for (const line of content.replace(/\r\n?/g, "\n").split("\n")) {
    const value = trim(line);
    if (!value) drain();
    else if (value === "---" || value === "***" || value === "* * *") {
      drain(); add("scene_break", value);
    } else if (/^#{1,6} +[^ ]/u.test(value)) {
      drain(); add("heading", trim(value.replace(/^#{1,6} +/u, "")));
    } else lines.push(line);
  }
  drain();
  return blocks;
}

export function deviceScope(detail: EditorLineageState, chapter: string, book?: string): DeviceDraftScope | null {
  if (!validChapter(detail.chapter, chapter, book) || !versionId(detail.version?.id) || detail.version.chapter_id !== chapter) return null;
  try {
    const api = readServiceOrigin(import.meta.env.VITE_AXIS_SERVICE_ORIGIN);
    return [api ?? location.origin + "/api", getUserId(), detail.chapter.book_id, chapter];
  } catch {
    return null;
  }
}

export function deviceDraftBody(body: unknown): ReturnType<typeof editorDraftBody> | null {
  if (typeof body !== "string" || body.length > EDITOR_DRAFT_BODY_LIMIT ||
      new TextEncoder().encode(body).byteLength > EDITOR_DRAFT_BODY_LIMIT) return null;
  let value: unknown;
  try { value = JSON.parse(body); } catch { return null; }
  if (!exactObject(value, ["content", "base_version", "base_revision", "editor_document", "paragraph_lineage"]) ||
      !validStoredContent(value.content) || !versionId(value.base_version) || !revision(value.base_revision)) return null;
  const { content, base_version: version, base_revision: base, editor_document: doc, paragraph_lineage: links } = value;
  if (!validEditorDocument(doc, content, segmented(content))) return null;
  if (!Array.isArray(links) || (links.length > 0 && !checkParagraphLineage(links, doc))) return null;
  const rebuilt = editorDraftBody(content, version, base, doc, links);
  return JSON.stringify(rebuilt) === body ? rebuilt : null;
}

export function validDeviceRecord(value: unknown, scope: DeviceDraftScope): value is DeviceDraftRecord {
  return exactObject(value, ["schema", "key", "scope", "episode", "sequence", "keptAt", "body"]) &&
    value.schema === 1 && uuidV4(value.episode) &&
    integer(value.sequence, 1) && integer(value.keptAt, 0, 8_640_000_000_000_000) &&
    sameTuple(value.scope, scope) && sameTuple(value.key, [...scope, value.episode]) &&
    deviceDraftBody(value.body) !== null;
}

export function sameDeviceRecord(a: DeviceDraftRecord, b: DeviceDraftRecord): boolean {
  return sameTuple(a.key, b.key) && a.sequence === b.sequence && a.body === b.body;
}
