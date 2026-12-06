ALTER TABLE bookmarks ADD COLUMN pinned_at TEXT;
CREATE INDEX IF NOT EXISTS idx_bookmarks_pinned ON bookmarks(pinned_at);
