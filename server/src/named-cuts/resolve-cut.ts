import type { Pool, PoolClient } from "pg";

type Read = Pick<Pool | PoolClient, "query">;
export type LiveSnapshotSelection = Readonly<{
  seriesId: string; chapterId: string; versionId: string; snapshotId: string;
}>;
export type LiveSnapshotCut = Readonly<{
  kind: "snapshot"; series_id: string; chapter_id: string; version_id: string; snapshot_id: string;
  l_seq: string; pack_pins: Readonly<Record<string, never>>;
}>;
const keys = ["seriesId", "chapterId", "versionId", "snapshotId"];
const pins: Readonly<Record<string, never>> = Object.freeze({});
function exact(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

// This point-in-time lookup is not reusable authorization for a later Serve read.
// Its actor comes from existing trusted identity, not a supplied role or grant.
export async function resolveLiveSnapshotCut(
  read: Read, actorId: string, cut: LiveSnapshotSelection,
): Promise<LiveSnapshotCut | null> {
  if (!exact(actorId, /^usr_[a-z0-9]{2,32}$/) || !cut || typeof cut !== "object"
    || Object.keys(cut).length !== keys.length || !keys.every(k => Object.hasOwn(cut,k))) return null;
  const {seriesId,chapterId,versionId,snapshotId}=cut;
  if (!exact(seriesId, /^ser_[0-9a-f]{12}$/)
    || !exact(chapterId, /^ch_[0-9a-f]{12}$/)
    || !exact(versionId, /^ver_[0-9a-f]{12}$/)
    || !exact(snapshotId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)) return null;

  const result = await read.query<{ l_seq: string }>(
    `SELECT nc.l_seq::text AS l_seq
       FROM series s
       JOIN books b ON b.series_id = s.id
       JOIN chapters c ON c.book_id = b.id AND c.id = $3
       JOIN chapter_versions v ON v.chapter_id = c.id AND v.series_id = s.id AND v.id = $4
       JOIN named_cuts nc ON nc.chapter_id = c.id AND nc.version_id = v.id AND nc.series_id = s.id
          AND nc.l_seq = v.l_seq
       JOIN snapshot_label_lifecycles sl ON sl.chapter_id = nc.chapter_id AND sl.version_id = nc.version_id
       JOIN ledger l ON l.series_id = nc.series_id AND l.l_seq = nc.l_seq
      WHERE s.id = $2 AND s.owner_id = $1 AND nc.kind = 'snapshot'
        AND sl.snapshot_id = $5::uuid AND sl.removed_name_hash IS NULL AND sl.removed_created_at IS NULL
        AND nc.pack_pins = '{}'::jsonb`,
    [actorId,seriesId,chapterId,versionId,snapshotId],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  if (result.rows.length !== 1 || !row || !exact(row.l_seq,/^[1-9][0-9]*$/)) throw new Error("Invalid snapshot coordinate");
  return Object.freeze({kind:"snapshot",series_id:seriesId,chapter_id:chapterId,
    version_id:versionId,snapshot_id:snapshotId,l_seq:row.l_seq,pack_pins:pins});
}
