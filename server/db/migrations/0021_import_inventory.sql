CREATE TABLE import_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid()
        CHECK (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
    series_id text NOT NULL REFERENCES series(id) ON DELETE RESTRICT,
    adapter text COLLATE "C" NOT NULL CHECK (adapter IN ('docx', 'epub')),
    project_kind text COLLATE "C" NOT NULL CHECK (project_kind IN ('source', 'assigned')),
    project_id text COLLATE "C" NOT NULL CHECK (octet_length(project_id) BETWEEN 1 AND 1024
        AND (project_kind = 'source' OR project_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')),
    source_hash text COLLATE "C" NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
    inventory_sha256 text COLLATE "C" NOT NULL CHECK (inventory_sha256 ~ '^[0-9a-f]{64}$'),
    status text NOT NULL DEFAULT 'planned'
        CHECK (status IN ('planned', 'running', 'paused', 'done', 'undone', 'cancelled')),
    selection jsonb,
    language text,
    depth text,
    plan jsonb,
    estimate jsonb,
    report jsonb,
    bulk_operation_id text,
    started_at timestamptz,
    finished_at timestamptz,
    UNIQUE (id, series_id),
    UNIQUE (series_id, adapter, project_kind, project_id, source_hash)
);

CREATE TABLE import_items (
    run_id uuid NOT NULL,
    series_id text NOT NULL,
    ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 256),
    source_id text COLLATE "C" CHECK (octet_length(source_id) BETWEEN 1 AND 1024),
    kind text NOT NULL CHECK (kind IN (
        'manuscript', 'structure', 'entity', 'event', 'plan', 'research', 'annotation',
        'version', 'discard', 'other'
    )),
    path text COLLATE "C" CHECK (octet_length(path) BETWEEN 1 AND 1024),
    fingerprint text COLLATE "C" NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    labels jsonb NOT NULL CHECK (jsonb_typeof(labels) = 'array'),
    links jsonb NOT NULL CHECK (jsonb_typeof(links) = 'array'),
    anchor jsonb CHECK (jsonb_typeof(anchor) = 'object'),
    payload jsonb NOT NULL,
    class text,
    destination_ref text,
    status text CHECK (status IN ('transferred', 'candidate', 'ruled', 'kept', 'skipped', 'rejected', 'unplaced')),
    ruling_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(ruling_ids) = 'array'),
    PRIMARY KEY (run_id, ordinal),
    FOREIGN KEY (run_id, series_id) REFERENCES import_runs(id, series_id) ON DELETE RESTRICT
);

CREATE INDEX import_items_run_source_idx ON import_items(run_id, source_id);
CREATE INDEX import_items_series_fingerprint_idx ON import_items(series_id, fingerprint);
