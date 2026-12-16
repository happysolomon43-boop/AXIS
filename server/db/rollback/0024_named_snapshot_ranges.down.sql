LOCK TABLE named_snapshot_ranges IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM named_snapshot_ranges) THEN
    RAISE EXCEPTION 'Cannot remove nonempty named_snapshot_ranges';
  END IF;
END;
$$;
DROP TABLE named_snapshot_ranges;
DROP FUNCTION axis_check_named_snapshot_range();
DELETE FROM schema_migrations WHERE filename = '0024_named_snapshot_ranges.sql';
