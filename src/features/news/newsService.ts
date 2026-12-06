import { invoke } from "@tauri-apps/api/core";
import type { FetchedNewsItem, NewsFeedSource, NewsSummary } from "./types";

export function fetchNewsFeeds(sources: NewsFeedSource[]): Promise<FetchedNewsItem[]> {
  return invoke<FetchedNewsItem[]>("fetch_news_feeds", {
    feeds: sources.map(({ url, source, topic }) => ({ url, source, topic })),
  });
}

export function summarizeNewsItems(items: FetchedNewsItem[], topics: readonly string[], limit: number): Promise<NewsSummary[]> {
  return invoke<NewsSummary[]>("summarize_news_items", { items, topics: [...topics], limit });
}
