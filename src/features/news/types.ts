export interface NewsFeedSource {
  url: string;
  source: string;
  topic: string;
  keywords?: string[];
}

export interface FetchedNewsItem {
  title: string;
  link: string;
  source: string;
  topic: string;
  publishedAt: string | null;
  summary: string | null;
}

export interface NewsSummary {
  link: string;
  topic: string;
  summary: string;
}

export interface NewsItem {
  id: string;
  title: string;
  link: string;
  source: string;
  topic: string | null;
  summary: string | null;
  publishedAt: string | null;
  fetchedDate: string;
  createdAt: string;
}

export type NewsDraft = Omit<NewsItem, "id" | "createdAt" | "fetchedDate">;

export interface NewsStore {
  listNews(date: string): Promise<NewsItem[]>;
  replaceNews(date: string, items: NewsDraft[]): Promise<void>;
  pruneNews(beforeDate: string): Promise<void>;
}
