LOCK TABLE scraps IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM scraps) THEN
        RAISE EXCEPTION 'Cannot remove nonempty scraps';
    END IF;
END;
$$;
DROP TABLE scraps;
DELETE FROM schema_migrations WHERE filename = '0022_scraps_capture.sql';
