import type { Pool } from "pg";
import { readActiveVersionId, readChapterRow, type ChapterRef, type ChapterRow } from "../corpus/repo.js";
import { transaction } from "../db/transaction.js";
import { AppError } from "../errors.js";
import { readChapterSync } from "../sync/read.js";

export type EndRevisionRequest = { expected_active_version_id: string; expected_revision_token: string };
export type EndRevisionWritten = {
  chapter: ChapterRow;
  active_version_id: string;
  sync: {state: "in_book"; same: true} | {state: "edited"; same: false};
};

type Reason = "released_book" | "active_changed" | "revision_changed";
function refuse(reason: Reason): never {
  throw new AppError(409, "end_revision_conflict", "Revision could not be ended", {reason});
}

export function endChapterRevision(pool: Pool, chapter: ChapterRef, actorId: string, body: EndRevisionRequest): Promise<EndRevisionWritten> {
  return transaction(pool, "BEGIN", async client => {
    await client.query("SELECT id FROM series WHERE id = $1 FOR NO KEY UPDATE", [chapter.series_id]);
    const { rows: [owned] } = await client.query<{status: string}>(
      "SELECT b.status FROM books b JOIN chapters c ON c.book_id = b.id JOIN series s ON s.id = b.series_id WHERE c.id = $1 AND b.id = $2 AND s.id = $3 AND s.owner_id = $4 FOR SHARE OF b",
      [chapter.id, chapter.book_id, chapter.series_id, actorId],
    );
    if (!owned) throw new AppError(404, "not_found", "Chapter not found");
    if (owned.status === "released") refuse("released_book");
    const active = await readActiveVersionId(client, chapter.id);
    if (active === null) throw new AppError(409, "not_in_book", "Chapter has no Book version");
    if (active !== body.expected_active_version_id) refuse("active_changed");
    const {rows: [mark]} = await client.query<{book_version: string; revision_token: string}>(
      "SELECT book_version, revision_token FROM chapter_pullbacks WHERE chapter_id = $1", [chapter.id],
    );
    if (mark?.book_version === active) {
      if (mark.revision_token !== body.expected_revision_token) refuse("revision_changed");
      const deleted = await client.query("DELETE FROM chapter_pullbacks WHERE chapter_id=$1 AND book_version=$2 AND revision_token=$3", [chapter.id,active,body.expected_revision_token]);
      if (deleted.rowCount !== 1) throw new Error("Revision mark not deleted");
    }
    const sync = await readChapterSync(client, chapter.id);
    let clear: EndRevisionWritten["sync"];
    if (sync.state === "in_book" && sync.same === true) clear = {state:"in_book",same:true};
    else if (sync.state === "edited" && sync.same === false) clear = {state:"edited",same:false};
    else throw new Error("Inconsistent clear revision state");
    return {chapter:await readChapterRow(client,chapter.id),active_version_id:active,sync:clear};
  });
}
