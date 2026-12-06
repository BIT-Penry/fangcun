export interface DailyStatus {
  date: string;
  emoji: string;
  words: string;
  updatedAt: string;
}

export interface StatusStore {
  getStatus(date: string): Promise<DailyStatus | null>;
  saveStatus(date: string, emoji: string, words: string): Promise<void>;
}
