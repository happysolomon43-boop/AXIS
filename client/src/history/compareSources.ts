import { getStoredText, getEditorLineageState, validStoredContent } from "../api/endpoints";
import { ApiError } from "../api/http";
import { versionId } from "../api/validation";
import { DRAFT_HEAD_CHOICE_ID } from "./comparePair";

export type CompareSource =
  | { kind: "version"; id: string; content: string }
  | { kind: "draft-head"; id: typeof DRAFT_HEAD_CHOICE_ID; content: string; base_version: string; base_version_no: number; revision: number };

export async function getCompareSource(chapterId: string, choiceId: string, signal?: AbortSignal): Promise<CompareSource> {
  if (choiceId !== DRAFT_HEAD_CHOICE_ID) {
    const { version_id, content } = await getStoredText(chapterId, choiceId, signal);
    return { kind: "version", id: version_id, content };
  }
  const { version, draft } = await getEditorLineageState(chapterId, undefined, signal);
  if (!version || !versionId(version.id) || !Number.isSafeInteger(version.version_no) || version.version_no < 1 ||
      (draft !== null && (draft.base_version !== version.id || !Number.isInteger(draft.revision) || draft.revision < 1 || draft.revision > 2147483647))) {
    throw new ApiError(200, "unreadable", "unreadable", null);
  }
  const content = draft === null ? version.content : draft.content;
  if (!validStoredContent(content)) throw new ApiError(200, "unreadable", "unreadable", null);
  return { kind: "draft-head", id: DRAFT_HEAD_CHOICE_ID, content, base_version: version.id,
    base_version_no: version.version_no, revision: draft === null ? 0 : draft.revision };
}
