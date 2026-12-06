CREATE TABLE IF NOT EXISTS news_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  link TEXT NOT NULL,
  source TEXT NOT NULL,
  topic TEXT,
  summary TEXT,
  published_at TEXT,
  fetched_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_items_date ON news_items(fetched_date, published_at);

CREATE TABLE IF NOT EXISTS daily_status (
  status_date TEXT PRIMARY KEY,
  emoji TEXT NOT NULL,
  words TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
