LOCK TABLE chapter_pullbacks IN ACCESS EXCLUSIVE MODE;
DROP TRIGGER chapter_pullbacks_keep_revision_token ON chapter_pullbacks;
DROP FUNCTION axis_keep_revision_token();
ALTER TABLE chapter_pullbacks
    DROP CONSTRAINT chapter_pullbacks_revision_token_v4,
    DROP COLUMN revision_token;
DELETE FROM schema_migrations WHERE filename = '0019_revision_mark_token.sql';
