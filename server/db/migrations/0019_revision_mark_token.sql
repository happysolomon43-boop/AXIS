ALTER TABLE chapter_pullbacks
    ADD COLUMN revision_token uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD CONSTRAINT chapter_pullbacks_revision_token_v4 CHECK (
        revision_token::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    );

CREATE FUNCTION axis_keep_revision_token() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.book_version = OLD.book_version THEN
        NEW.revision_token := OLD.revision_token;
    ELSE
        NEW.revision_token := gen_random_uuid();
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER chapter_pullbacks_keep_revision_token
    BEFORE UPDATE ON chapter_pullbacks
    FOR EACH ROW EXECUTE FUNCTION axis_keep_revision_token();
