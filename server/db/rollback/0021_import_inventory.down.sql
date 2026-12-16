LOCK TABLE import_runs, import_items IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM import_runs) OR EXISTS (SELECT 1 FROM import_items) THEN
        RAISE EXCEPTION 'Cannot remove nonempty import inventory';
    END IF;
END;
$$;
DROP TABLE import_items;
DROP TABLE import_runs;
DELETE FROM schema_migrations WHERE filename = '0021_import_inventory.sql';
