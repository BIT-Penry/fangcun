import { type Explanation, type Paper, type Subscription, latestPapers, paperKey, validId } from "./papers";

export const TOPICS_KEY = "fangcun:papers:subscriptions:v1";
const CACHE_KEY = "fangcun:papers:cache:v1";
export const UNREAD_KEY = "fangcun:papers:unread";

export interface PaperCache {
  feeds: Record<string, { date: string; papers: Paper[]; partial?: boolean; related?: Paper[]; retryAt?: number }>;
  explanations: Record<string, Explanation>;
  read: string[];
}

export function readTopics(): Subscription[] {
  const topics = JSON.parse(localStorage.getItem(TOPICS_KEY) ?? "[]");
  if (!Array.isArray(topics) || !topics.every((t) => t && typeof t.id === "string"
    && [t.name, t.keywords, t.exclude, t.categories].every((s) => typeof s === "string")
    && [1, 3, 7].includes(t.days))) throw new Error("无法读取本地订阅");
  return topics;
}

function validPapers(papers: unknown): papers is Paper[] {
  return Array.isArray(papers) && papers.every((p) => p && typeof p.id === "string" && validId(p.id)
    && typeof p.title === "string" && Number.isFinite(Date.parse(p.updated)));
}

export function readCache(subscriptions: Subscription[]): PaperCache {
  const empty = { feeds: {}, explanations: {}, read: [] };
  try {
    const stored: PaperCache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (!stored) return empty;
    const feeds: PaperCache["feeds"] = {};
    for (const { id } of subscriptions) {
      const feed = stored.feeds[id];
      if (!feed || !validPapers(feed.papers)) continue;
      if (!validPapers(feed.related)) delete feed.related;
      feeds[id] = feed;
    }
    return { feeds, read: Array.isArray(stored.read) ? stored.read : [], explanations: stored.explanations ?? {} };
  } catch { return empty; }
}

// Keep only records still referenced by an active subscription, keyed by version.
export function compactCache(cache: PaperCache) {
  const keys = new Set(Object.values(cache.feeds).flatMap((feed) => feed.papers.map(paperKey)));
  const read = cache.read.filter((key) => keys.has(key));
  // Suggestions can be explained, but never contribute to subscription read counts.
  for (const feed of Object.values(cache.feeds)) feed.related?.forEach((p) => keys.add(paperKey(p)));
  const explanations = Object.fromEntries(Object.entries(cache.explanations).filter(([key]) => keys.has(key)));
  return { feeds: cache.feeds, read, explanations };
}

export function writeCache(cache: PaperCache) {
  const data = JSON.stringify(cache);
  if (data.length > 1_000_000) throw new Error("论文缓存超出本地容量，本次结果仅在当前页面有效");
  localStorage.setItem(CACHE_KEY, data);
  const read = new Set(cache.read);
  const latest = latestPapers(Object.values(cache.feeds).flatMap((feed) => feed.papers));
  const unread = latest.filter((paper) => !read.has(paperKey(paper))).length;
  localStorage.setItem(UNREAD_KEY, String(unread));
  return unread;
}
