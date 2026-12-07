LOCK TABLE binder_groups IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM binder_groups) THEN
        RAISE EXCEPTION 'Cannot remove nonempty binder_groups';
    END IF;
END;
$$;
DROP TABLE binder_groups;
ALTER TABLE books DROP CONSTRAINT books_id_series_id_unique;
ALTER TABLE chapters DROP CONSTRAINT chapters_id_book_id_unique;
ALTER TABLE books DROP CONSTRAINT books_parts_revision_v4, DROP COLUMN parts_revision;
DELETE FROM schema_migrations WHERE filename = '0020_binder_groups.sql';
