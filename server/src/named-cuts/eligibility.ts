export const snapshotNamingWordCountSql = `COALESCE((
  SELECT sum(axis_word_count(b.text))
  FROM blocks AS b WHERE b.version_id = v.id AND b.kind IN ('paragraph', 'heading')
), 0)`;

export const snapshotNamingSourceSql = `((v.source = 'draft_edit' AND l.op = 'chapter.version.append') OR
  (v.source = 'checkpoint' AND l.op IN ('chapter.checkpoint', 'chapter.keep_mine.checkpoint')
    AND COALESCE(v.id = ANY(l.target_ids), false)
    AND sl.removed_name_hash IS NOT NULL AND sl.removed_created_at IS NOT NULL))`;

export const snapshotNamingEligibleSql = `(nc.version_id IS NULL AND book.status <> 'released'
  AND ${snapshotNamingSourceSql} AND ${snapshotNamingWordCountSql} > 0)`;
