import type { DatabasePort } from "../../shared/db/types";
import type { DailyStatus, StatusStore } from "./types";

interface StatusRow {
  status_date: string;
  emoji: string;
  words: string;
  updated_at: string;
}

export class StatusRepository implements StatusStore {
  constructor(
    private readonly db: DatabasePort,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async getStatus(date: string): Promise<DailyStatus | null> {
    const [row] = await this.db.select<StatusRow>(
      "SELECT status_date, emoji, words, updated_at FROM daily_status WHERE status_date = $1",
      [date],
    );
    return row
      ? { date: row.status_date, emoji: row.emoji, words: row.words, updatedAt: row.updated_at }
      : null;
  }

  async saveStatus(date: string, emoji: string, words: string): Promise<void> {
    const timestamp = this.now();
    await this.db.execute(
      `INSERT INTO daily_status(status_date, emoji, words, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT(status_date) DO UPDATE SET
         emoji = excluded.emoji,
         words = excluded.words,
         updated_at = excluded.updated_at`,
      [date, emoji, words.trim(), timestamp],
    );
  }
}
