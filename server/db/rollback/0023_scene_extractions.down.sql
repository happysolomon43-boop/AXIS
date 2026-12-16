LOCK TABLE scene_extractions IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM scene_extractions) THEN
    RAISE EXCEPTION 'Cannot remove nonempty scene_extractions';
  END IF;
END;
$$;
DROP TABLE scene_extractions;
DELETE FROM schema_migrations WHERE filename = '0023_scene_extractions.sql';
