import type { DatabasePort } from "../../shared/db/types";
import type { NewsDraft, NewsItem, NewsStore } from "./types";

interface NewsRow {
  id: string;
  title: string;
  link: string;
  source: string;
  topic: string | null;
  summary: string | null;
  published_at: string | null;
  fetched_date: string;
  created_at: string;
}

function toNewsItem(row: NewsRow): NewsItem {
  return {
    id: row.id,
    title: row.title,
    link: row.link,
    source: row.source,
    topic: row.topic,
    summary: row.summary,
    publishedAt: row.published_at,
    fetchedDate: row.fetched_date,
    createdAt: row.created_at,
  };
}

export class NewsRepository implements NewsStore {
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly db: DatabasePort,
    private readonly createId: () => string = () => crypto.randomUUID(),
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  private enqueueWrite(task: () => Promise<void>): Promise<void> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  /** 按写入顺序返回，保持筛选后的排序。 */
  async listNews(date: string): Promise<NewsItem[]> {
    const rows = await this.db.select<NewsRow>(
      `SELECT id, title, link, source, topic, summary, published_at, fetched_date, created_at
       FROM news_items
       WHERE fetched_date = $1
       ORDER BY rowid`,
      [date],
    );
    return rows.map(toNewsItem);
  }

  replaceNews(date: string, items: NewsDraft[]): Promise<void> {
    return this.enqueueWrite(async () => {
      await this.db.execute("DELETE FROM news_items WHERE fetched_date = $1", [date]);
      const timestamp = this.now();
      const seenLinks = new Set<string>();
      for (const item of items) {
        if (seenLinks.has(item.link)) continue;
        seenLinks.add(item.link);
        await this.db.execute(
          `INSERT INTO news_items(id, title, link, source, topic, summary, published_at, fetched_date, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [this.createId(), item.title, item.link, item.source, item.topic, item.summary, item.publishedAt, date, timestamp],
        );
      }
    });
  }

  pruneNews(beforeDate: string): Promise<void> {
    return this.enqueueWrite(async () => {
      await this.db.execute("DELETE FROM news_items WHERE fetched_date < $1", [beforeDate]);
    });
  }
}
