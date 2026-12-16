CREATE TABLE scraps (
  series_id text NOT NULL REFERENCES series(id) ON DELETE RESTRICT,
  id uuid NOT NULL CHECK (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  captured_by text NOT NULL CHECK (captured_by ~ '^usr_[a-z0-9]{2,32}$'),
  content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 12288 AND strpos(content, chr(13)) = 0),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', clock_timestamp()),
  source text NOT NULL DEFAULT 'capture' CHECK (source = 'capture'),
  status text NOT NULL DEFAULT 'inbox' CHECK (status = 'inbox'),
  PRIMARY KEY (series_id, id)
);
CREATE INDEX scraps_inbox_cursor_idx ON scraps(series_id, created_at DESC, id DESC);
