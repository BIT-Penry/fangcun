CREATE TABLE IF NOT EXISTS vocabulary (
  term_key TEXT PRIMARY KEY,
  term TEXT NOT NULL,
  definition TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  mastered INTEGER NOT NULL DEFAULT 0 CHECK(mastered IN (0, 1)),
  updated_at TEXT NOT NULL
);
