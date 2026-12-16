-- Reading storage only. Admission, receipt verification and scene activation
-- belong to the future guarded writer, not this empty schema.
CREATE TABLE scene_extractions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id text NOT NULL REFERENCES series(id) ON DELETE RESTRICT,
  scene_fingerprint text NOT NULL CHECK (scene_fingerprint ~ '^[0-9a-f]{64}$'),
  extractor_version text NOT NULL CHECK (
    octet_length(extractor_version) BETWEEN 1 AND 200
    AND extractor_version !~ '^[[:space:]]|[[:space:]]$'
    AND strpos(extractor_version, chr(10)) = 0 AND strpos(extractor_version, chr(13)) = 0
  ),
  context_hash text NOT NULL CHECK (context_hash ~ '^[0-9a-f]{64}$'),
  context_deps jsonb NOT NULL CHECK (jsonb_typeof(context_deps) = 'array'),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  l_seq bigint NOT NULL CHECK (l_seq >= 1),
  CONSTRAINT scene_extractions_memo_key UNIQUE (series_id, scene_fingerprint, extractor_version),
  CONSTRAINT scene_extractions_series_ledger_fk FOREIGN KEY (series_id, l_seq)
    REFERENCES ledger(series_id, l_seq) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX scene_extractions_ledger_idx ON scene_extractions(series_id, l_seq);
CREATE TRIGGER scene_extractions_immutable
  BEFORE UPDATE OR DELETE ON scene_extractions
  FOR EACH ROW EXECUTE FUNCTION axis_reject_change();
