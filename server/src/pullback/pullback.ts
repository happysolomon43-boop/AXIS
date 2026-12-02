import { reportFailure } from "../logging.js";
import type { Pool } from "pg";
import { readActiveVersionId, readChapterRow, type ChapterRef, type ChapterRow, type SceneRow } from "../corpus/repo.js";
import { AppError } from "../errors.js";
import { validateEditorDocument } from "../drafts/editor-document.js";
import { validateParagraphLineage } from "../drafts/paragraph-lineage.js";
import type { DraftBlock } from "../drafts/repository.js";

export type PullBackWritten = { chapter: ChapterRow; active_version_id: string };
type Reason = "released_book" | "active_changed" | "base_choice_required";
function refuse(reason: Reason): never {
  throw new AppError(409, "pull_back_conflict", "Pull back requires a different action", { reason });
}
type SceneHints = Pick<SceneRow, "pov_hint" | "location_hint" | "time_hint" | "time_mode">;

export async function pullBackChapter(pool: Pool, chapter: ChapterRef, actorId: string, expectedActiveVersionId?: string): Promise<PullBackWritten | null> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SELECT id FROM series WHERE id = $1 FOR NO KEY UPDATE", [chapter.series_id]);
    const { rows: [owned] } = await client.query<{status: string}>(
      "SELECT b.status FROM books b JOIN chapters c ON c.book_id = b.id JOIN series s ON s.id = b.series_id WHERE c.id = $1 AND b.id = $2 AND s.id = $3 AND s.owner_id = $4 FOR SHARE OF b",
      [chapter.id, chapter.book_id, chapter.series_id, actorId],
    );
    if (!owned) { await client.query("ROLLBACK"); return null; }
    if (owned.status === "released") refuse("released_book");
    const activeVersionId = await readActiveVersionId(client, chapter.id);
    if (activeVersionId === null) throw new AppError(409, "not_in_book", "Chapter has no Book version");
    if (expectedActiveVersionId !== undefined && expectedActiveVersionId !== activeVersionId) refuse("active_changed");
    const { rows: [mark] } = await client.query<{book_version: string}>(
      "SELECT book_version FROM chapter_pullbacks WHERE chapter_id = $1", [chapter.id],
    );
    if (mark?.book_version !== activeVersionId) {
      const { rows: [state] } = await client.query<{latest_id: string; working: string; equal: boolean; hints_equal: boolean}>(
        "SELECT v.id AS latest_id, COALESCE(d.content, v.content) AS working, convert_to(COALESCE(d.content, v.content), 'UTF8') = convert_to(a.content, 'UTF8') AS equal, v.hints_hash = a.hints_hash AS hints_equal FROM chapter_versions v JOIN chapter_versions a ON a.chapter_id = v.chapter_id AND a.id = $2 LEFT JOIN chapter_drafts d ON d.chapter_id = v.chapter_id WHERE v.chapter_id = $1 ORDER BY v.version_no DESC LIMIT 1",
        [chapter.id, activeVersionId],
      );
      if (!state) throw new Error("Missing revision base");
      if (!state.equal || !state.hints_equal) refuse("base_choice_required");
      // A version insert clears the mutable head. Preserve an admitted exact
      // structured pair under this same Series lock, never infer it from raw text.
      const { rows: [structured] } = await client.query<{
        base_version: string; content: string; editor_document: unknown; paragraph_lineage: unknown; blocks: DraftBlock[];
      }>(`SELECT base_version, content, editor_document, paragraph_lineage, axis_segment(content) AS blocks
         FROM chapter_drafts WHERE chapter_id = $1
           AND (editor_document IS NOT NULL OR paragraph_lineage IS NOT NULL)`, [chapter.id]);
      if (structured) {
        if (structured.base_version !== state.latest_id || structured.content !== state.working || structured.editor_document === null) {
          throw new Error("Invalid structured Draft base");
        }
        try {
          const document = validateEditorDocument(structured.editor_document, structured.content, structured.blocks);
          if (structured.paragraph_lineage !== null && validateParagraphLineage(structured.paragraph_lineage, document) === null) {
            throw new Error("Invalid persisted lineage");
          }
        } catch { throw new Error("Invalid persisted structured Draft"); }
      }
      const { rows: scenes } = await client.query<SceneHints>(
        "SELECT pov_hint, location_hint, time_hint, time_mode FROM scenes WHERE version_id = $1 ORDER BY ordinal", [activeVersionId],
      );
      const hints = scenes.map(({pov_hint: pov, location_hint: location, time_hint: time, time_mode}) =>
        pov === null && location === null && time === null && time_mode === "linear" ? null : {pov, location, time, time_mode});
      await client.query("SELECT commit_inputs($1, 'corpus', $2, 'chapter.pull_back', $3::jsonb)", [
        chapter.series_id, actorId, JSON.stringify([{kind: "chapter_version", chapter_id: chapter.id,
          source: "draft_edit", parent_version: state.latest_id, content: state.working, activate: false,
          ...(hints.some(hint => hint !== null) ? {hints} : {})}]),
      ]);
      if (structured) {
        const { rows: [next] } = await client.query<{ id: string; parent_version: string; content: string; source: string }>(
          "SELECT id, parent_version, content, source FROM chapter_versions WHERE chapter_id = $1 ORDER BY version_no DESC LIMIT 1", [chapter.id]);
        if (!next || next.id === state.latest_id || next.parent_version !== state.latest_id ||
            next.content !== structured.content || next.source !== "draft_edit") {
          throw new Error("Cannot prove structured Draft rebase");
        }
        await client.query(
          "INSERT INTO chapter_drafts (chapter_id, base_version, content, revision, editor_document, paragraph_lineage) VALUES ($1,$2,$3,1,$4::jsonb,$5::jsonb)",
          [chapter.id, next.id, structured.content, JSON.stringify(structured.editor_document),
            structured.paragraph_lineage === null ? null : JSON.stringify(structured.paragraph_lineage)],
        );
      }
      await client.query(
        "INSERT INTO chapter_pullbacks (chapter_id, book_version) VALUES ($1, $2) ON CONFLICT (chapter_id) DO UPDATE SET book_version = EXCLUDED.book_version",
        [chapter.id, activeVersionId],
      );
    }
    const chapterRow = await readChapterRow(client, chapter.id);
    await client.query("COMMIT");
    return { chapter: chapterRow, active_version_id: activeVersionId };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { reportFailure("database_rollback_failed", rollbackError); discardClient = true; }
    throw error;
  } finally { client.release(discardClient); }
}
