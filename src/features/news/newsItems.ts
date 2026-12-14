import { NEWS_TOPICS, type NewsTopic } from "./sources";
import type { FetchedNewsItem, NewsDraft, NewsFeedSource, NewsItem, NewsSummary } from "./types";

const MAX_NEWS_AGE_MS = 14 * 86_400_000;
const NOISE_PATTERN = /有期徒刑|俄乌冲突|空袭|炮轰|出轨|离婚|概念股涨停|股价暴跌|要闻提示|Drone Radio Show|Video Friday/i;
const PROMOTION_TITLE = /融资|募资|估值|上市敲钟|财报|峰会|投资|亮相|大会预告|报名|倒计时|招募|早报|晚报|周报|专访|圆桌|直播预告|官宣合作|战略合作|任命|入职|离职|收购|\b(funding|raises?|invests?|acqui(res?|sition)|partnerships?|partners? with|appointments?|appoints?|summit|conference|webinars?|podcasts?|roundup|sponsor(ed)?|earnings|joins? (?:the )?board)\b/i;
const LOW_ALTITUDE_EN_PATTERN = /\b(uav|mav|mavs|quadrotor|quadcopter|drone|drones|evtol|multirotor|aerial\s+robot|aerial\s+vehicle)\b/i;
const LOW_ALTITUDE_ZH_PATTERN = /低空经济|低空飞行|无人机|飞行汽车|飞控|航电/;
const EMBODIED_EN_PATTERN = /\b(humanoid|embodied|manipulation|locomotion|vla|quadruped|dexterous|teleoperation|whole-body|sim2real|robot|robotics|robotic)\b/i;
const EMBODIED_ZH_PATTERN = /具身智能|人形机器人|机械臂|灵巧手|四足机器人|双足|足式/;

/** 还原 Bing 跳转链接，并将 HF Daily Papers 镜像指向 Hugging Face Papers 原页。 */
export function unwrapRedirectLink(link: string): string {
  try {
    const url = new URL(link);
    if (url.hostname === "bing.com" || url.hostname.endsWith(".bing.com")) {
      const target = url.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target)) return target;
    }
    if (url.hostname === "tldr.takara.ai") {
      const match = url.pathname.match(/^\/p\/([0-9]+\.[0-9]+v?[0-9]*)$/i);
      if (match) return `https://huggingface.co/papers/${match[1]}`;
    }
  } catch { /* 保留原始链接 */ }
  return link;
}

export function normalizeTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function normalizeTopic(topic: string | null | undefined): NewsTopic {
  const value = (topic ?? "").trim();
  if (value === "具身智能") return "具身智能";
  if (value === "低空经济") return "低空经济";
  return "基模与AI";
}

export function inferNewsTopic(item: Pick<FetchedNewsItem, "title" | "summary" | "topic">): NewsTopic {
  const haystack = `${item.title} ${item.summary ?? ""}`;
  if (LOW_ALTITUDE_EN_PATTERN.test(haystack) || LOW_ALTITUDE_ZH_PATTERN.test(haystack)) {
    return "低空经济";
  }
  if (EMBODIED_EN_PATTERN.test(haystack) || EMBODIED_ZH_PATTERN.test(haystack)) {
    return "具身智能";
  }
  return normalizeTopic(item.topic);
}

export function isFreshAndClean(
  item: Pick<FetchedNewsItem, "title" | "summary" | "publishedAt">,
  nowMs: number = Date.now(),
  maxAgeDays: number = 14,
): boolean {
  const text = `${item.title} ${item.summary ?? ""}`;
  if (PROMOTION_TITLE.test(item.title) || NOISE_PATTERN.test(text)) return false;
  if (item.publishedAt) {
    const parsedMs = Date.parse(item.publishedAt);
    if (!Number.isNaN(parsedMs) && nowMs - parsedMs > maxAgeDays * (MAX_NEWS_AGE_MS / 14)) {
      return false;
    }
  }
  return true;
}

export function matchesKeywords(item: FetchedNewsItem, keywords: string[] | undefined): boolean {
  if (!keywords || keywords.length === 0) return true;
  const text = `${item.title} ${item.summary ?? ""}`.toLocaleLowerCase();
  return keywords.some((keyword) => text.includes(keyword.toLocaleLowerCase()));
}

export function compactRawSummary(summary: string | null | undefined, maxChars = 88): string | null {
  const text = (summary ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}…`;
}

function normalizeTitleKey(title: string): string {
  return title.replace(/[\s，。！？、：:,.!?“”"「」]+/g, "").toLocaleLowerCase();
}

export interface CurateOptions {
  maxPerTopic?: number;
  maxPerSource?: number;
  limit?: number;
  nowMs?: number;
}

/** 过滤噪音与过期条目，按三赛道自动归类并施加单源配额，防止高频源刷屏。 */
export function curateCandidates(
  fetched: FetchedNewsItem[],
  sources: NewsFeedSource[],
  options: CurateOptions = {},
): FetchedNewsItem[] {
  const maxPerTopic = options.maxPerTopic ?? 10;
  const maxPerSource = options.maxPerSource ?? 3;
  const limit = options.limit ?? 30;
  const nowMs = options.nowMs ?? Date.now();

  const keywordsBySource = new Map<string, string[]>();
  for (const source of sources) {
    if (source.keywords && source.keywords.length > 0) {
      keywordsBySource.set(source.source, source.keywords);
    }
  }

  const seenLinks = new Set<string>();
  const seenTitles = new Set<string>();
  const buckets = new Map<NewsTopic, FetchedNewsItem[]>(
    NEWS_TOPICS.map((topic) => [topic, []]),
  );
  const sourceCounts = new Map<NewsTopic, Map<string, number>>(
    NEWS_TOPICS.map((topic) => [topic, new Map()]),
  );

  for (const item of fetched) {
    const keywords = keywordsBySource.get(item.source);
    if (!matchesKeywords(item, keywords)) continue;
    if (!isFreshAndClean(item, nowMs)) continue;

    const cleanLink = unwrapRedirectLink(item.link);
    const titleKey = normalizeTitleKey(item.title);
    if (!titleKey || seenLinks.has(cleanLink) || seenTitles.has(titleKey)) continue;

    const topic = inferNewsTopic(item);
    const bucket = buckets.get(topic);
    const counts = sourceCounts.get(topic);
    if (!bucket || !counts) continue;
    if (bucket.length >= maxPerTopic) continue;

    const currentSourceCount = counts.get(item.source) ?? 0;
    if (currentSourceCount >= maxPerSource) continue;

    seenLinks.add(cleanLink);
    seenTitles.add(titleKey);
    counts.set(item.source, currentSourceCount + 1);
    bucket.push({ ...item, topic });
  }

  return interleaveBuckets(buckets, limit);
}

function interleaveBuckets<T>(buckets: Map<NewsTopic, T[]>, limit: number): T[] {
  const result: T[] = [];
  const cursors = new Map<NewsTopic, number>(NEWS_TOPICS.map((topic) => [topic, 0]));
  while (result.length < limit) {
    let progressed = false;
    for (const topic of NEWS_TOPICS) {
      const bucket = buckets.get(topic);
      const index = cursors.get(topic) ?? 0;
      if (!bucket || index >= bucket.length) continue;
      result.push(bucket[index]);
      cursors.set(topic, index + 1);
      progressed = true;
      if (result.length >= limit) break;
    }
    if (!progressed) break;
  }
  return result;
}

export function toDrafts(
  items: FetchedNewsItem[],
  limit = 15,
  maxPerSourcePerTopic = 2,
): NewsDraft[] {
  const buckets = new Map<NewsTopic, NewsDraft[]>(
    NEWS_TOPICS.map((topic) => [topic, []]),
  );
  const sourceCounts = new Map<NewsTopic, Map<string, number>>(
    NEWS_TOPICS.map((topic) => [topic, new Map()]),
  );

  for (const item of items) {
    const topic = inferNewsTopic(item);
    const bucket = buckets.get(topic);
    const counts = sourceCounts.get(topic);
    if (!bucket || !counts) continue;
    const count = counts.get(item.source) ?? 0;
    if (count >= maxPerSourcePerTopic) continue;

    counts.set(item.source, count + 1);
    bucket.push({
      title: item.title,
      link: unwrapRedirectLink(item.link),
      source: item.source,
      topic,
      summary: compactRawSummary(item.summary),
      publishedAt: normalizeTimestamp(item.publishedAt),
    });
  }

  return interleaveBuckets(buckets, limit);
}

/** 以 AI 返回的顺序为准，只保留能在抓取结果里找到原文的条目。 */
export function selectNewsItems(
  fetched: FetchedNewsItem[],
  summaries: NewsSummary[],
  limit = 15,
): NewsDraft[] {
  const byLink = new Map<string, FetchedNewsItem>();
  for (const item of fetched) {
    byLink.set(item.link, item);
    byLink.set(unwrapRedirectLink(item.link), item);
  }
  const seen = new Set<string>();
  const drafts: NewsDraft[] = [];
  for (const summary of summaries) {
    const item = byLink.get(summary.link) ?? byLink.get(unwrapRedirectLink(summary.link));
    if (!item || !summary.summary.trim()) continue;
    const cleanLink = unwrapRedirectLink(item.link);
    if (seen.has(cleanLink)) continue;
    seen.add(cleanLink);
    drafts.push({
      title: item.title,
      link: cleanLink,
      source: item.source,
      topic: normalizeTopic(summary.topic.trim() || item.topic),
      summary: summary.summary.trim(),
      publishedAt: normalizeTimestamp(item.publishedAt),
    });
    if (drafts.length >= limit) break;
  }
  return drafts;
}

/** 在「全部」视图中按三赛道轮询交错展示，确保每个方向首屏可见。 */
export function interleaveNewsByTopic(items: NewsItem[], limit: number): NewsItem[] {
  const buckets = new Map<NewsTopic, NewsItem[]>(
    NEWS_TOPICS.map((topic) => [topic, []]),
  );
  for (const item of items) {
    const topic = normalizeTopic(item.topic);
    buckets.get(topic)?.push(item);
  }
  return interleaveBuckets(buckets, limit);
}

export function formatNewsTime(value: string | null, today: string): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  const dateKey = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  if (dateKey === today) {
    return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(parsed);
  }
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(parsed);
}
