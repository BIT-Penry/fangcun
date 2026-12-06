CREATE TABLE vocabulary_books (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
);
INSERT INTO vocabulary_books(id, name) VALUES ('default', '默认单词本');
ALTER TABLE vocabulary ADD COLUMN book_id TEXT NOT NULL DEFAULT 'default' REFERENCES vocabulary_books(id);
