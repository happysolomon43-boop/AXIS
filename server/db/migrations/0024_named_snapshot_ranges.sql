-- Range coordinates only: the application does not publish a capture writer.
CREATE TABLE named_snapshot_ranges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id text NOT NULL REFERENCES series(id) ON DELETE RESTRICT,
  book_id text NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
  l_seq bigint NOT NULL CHECK (l_seq >= 1),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 200 AND label = axis_fold(label)),
  pack_pins jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (pack_pins = '{}'::jsonb),
  members jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (series_id, l_seq) REFERENCES ledger(series_id, l_seq) ON DELETE RESTRICT
);
CREATE INDEX named_snapshot_ranges_scope_idx ON named_snapshot_ranges(series_id, book_id, l_seq);

CREATE FUNCTION axis_check_named_snapshot_range() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  member_count integer;
  matched integer;
  in_order boolean;
BEGIN
  IF jsonb_typeof(NEW.members) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid named snapshot range' USING ERRCODE = 'AX002';
  END IF;
  member_count := jsonb_array_length(NEW.members);
  IF member_count NOT BETWEEN 2 AND 128 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.members) AS element(value)
    WHERE CASE jsonb_typeof(value)
      WHEN 'object' THEN NOT (value ?& ARRAY['chapter_id','version_id'])
        OR value - ARRAY['chapter_id','version_id'] <> '{}'::jsonb
        OR jsonb_typeof(value->'chapter_id') IS DISTINCT FROM 'string'
        OR jsonb_typeof(value->'version_id') IS DISTINCT FROM 'string'
        OR length(value->>'chapter_id') <> 15 OR (value->>'chapter_id') !~ '^ch_[0-9a-f]{12}$'
        OR length(value->>'version_id') <> 16 OR (value->>'version_id') !~ '^ver_[0-9a-f]{12}$'
      ELSE true
    END
  ) THEN
    RAISE EXCEPTION 'Invalid named snapshot range' USING ERRCODE = 'AX002';
  END IF;

  PERFORM 1 FROM series WHERE id = NEW.series_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid named snapshot range' USING ERRCODE = 'AX002'; END IF;
  PERFORM 1 FROM books WHERE id = NEW.book_id AND series_id = NEW.series_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid named snapshot range' USING ERRCODE = 'AX002'; END IF;

  -- The reference order is the insertion snapshot's Book order. Historical
  -- order replay is not wired, so refuse a stale historical cutoff instead
  -- of presenting today's order as correct at an older L.
  IF NEW.l_seq < (SELECT max(l_seq) FROM ledger WHERE series_id = NEW.series_id) THEN
    RAISE EXCEPTION 'Invalid named snapshot range' USING ERRCODE = 'AX002';
  END IF;

  WITH book_order AS (
    SELECT id, row_number() OVER (ORDER BY order_key COLLATE "C", id COLLATE "C") AS position
    FROM chapters WHERE book_id = NEW.book_id
  ), checked AS (
    SELECT entry.ordinal, b.position
    FROM jsonb_array_elements(NEW.members) WITH ORDINALITY AS entry(value,ordinal)
    JOIN book_order b ON b.id = entry.value->>'chapter_id'
    JOIN chapter_versions v ON v.id = entry.value->>'version_id'
      AND v.chapter_id = b.id AND v.series_id = NEW.series_id AND v.l_seq <= NEW.l_seq
  )
  SELECT count(*), min(position - ordinal) = max(position - ordinal)
    INTO matched, in_order FROM checked;
  IF matched <> member_count OR in_order IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Invalid named snapshot range' USING ERRCODE = 'AX002';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER named_snapshot_ranges_validate_before_insert
  BEFORE INSERT ON named_snapshot_ranges FOR EACH ROW EXECUTE FUNCTION axis_check_named_snapshot_range();

-- The label can be deleted without touching any Corpus version or Ledger row;
-- the captured order and coordinates cannot be changed in place.
CREATE TRIGGER named_snapshot_ranges_immutable
  BEFORE UPDATE ON named_snapshot_ranges FOR EACH ROW EXECUTE FUNCTION axis_reject_change();
