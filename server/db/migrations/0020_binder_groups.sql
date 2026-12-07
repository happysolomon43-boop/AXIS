ALTER TABLE books
    ADD COLUMN parts_revision uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD CONSTRAINT books_parts_revision_v4 CHECK (
        parts_revision::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ),
    ADD CONSTRAINT books_id_series_id_unique UNIQUE (id, series_id);

ALTER TABLE chapters
    ADD CONSTRAINT chapters_id_book_id_unique UNIQUE (id, book_id);

CREATE TABLE binder_groups (
    id text PRIMARY KEY DEFAULT ('part_' || left(replace(gen_random_uuid()::text, '-', ''), 12))
        CHECK (char_length(id) = 17 AND id ~ '^part_[0-9a-f]{12}$'),
    series_id text NOT NULL,
    book_id text NOT NULL,
    name text NOT NULL CHECK (
        name = btrim(name) AND char_length(name) BETWEEN 1 AND 200
        AND strpos(name, chr(13)) = 0 AND strpos(name, chr(10)) = 0
    ),
    first_chapter_id text NOT NULL,
    last_chapter_id text NOT NULL,
    collapsed boolean NOT NULL DEFAULT false,
    FOREIGN KEY (book_id, series_id) REFERENCES books (id, series_id)
        ON UPDATE NO ACTION ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (first_chapter_id, book_id) REFERENCES chapters (id, book_id)
        ON UPDATE NO ACTION ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (last_chapter_id, book_id) REFERENCES chapters (id, book_id)
        ON UPDATE NO ACTION ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX binder_groups_book_id_idx ON binder_groups (book_id);
