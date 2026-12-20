import { Channel, invoke } from "@tauri-apps/api/core";

export interface TopicDraft {
  name: string;
  keywords: string;
  exclude: string;
  categories: string;
}

export const paperDays = [1, 3, 7, 14, 30] as const;

export interface Subscription extends TopicDraft {
  id: string;
  days: typeof paperDays[number];
}

export interface Explanation {
  title: string;
  takeaway: string;
  problem: string;
  method: string;
  contribution: string;
}

export interface Paper {
  id: string;
  version: number;
  title: string;
  authors: string;
  summary: string;
  category: string;
  updated: string;
}

export const paperKey = (paper: Paper) => `${paper.id}v${paper.version}`;
export const validId = (id: string) => /^(?:\d{4}\.\d{4,5}|[a-zA-Z-]+(?:\.[A-Z]+)?\/\d{7})$/.test(id);
export const paperUrl = (id: string, pdf = false) => `https://arxiv.org/${pdf ? "pdf" : "abs"}/${id}`;

function splitList(text: string) {
  return [...new Set(text.split(/[,，、;；\n]/).map((word) => word.trim()).filter(Boolean))];
}

function phrases(words: string[]) {
  const terms = words.map((word) => /^[a-z0-9]+$/i.test(word) && !/^(AND|OR|ANDNOT)$/i.test(word) ? word : `"${word}"`);
  return "(" + terms.flatMap((word) => [`ti:${word}`, `abs:${word}`]).join(" OR ") + ")";
}

export function buildQuery({ keywords, categories, exclude }: TopicDraft) {
  if (/["\\]/.test(keywords + exclude)) throw new Error("关键词无需引号或反斜线");
  const groups = keywords.split("\n").map(splitList).filter((group) => group.length);
  const codes = splitList(categories);
  if (codes.some((code) => !/^[a-zA-Z-]+(?:\.[a-zA-Z-]+)?$/.test(code))) {
    throw new Error("请填写 arXiv 学科代码，例如 cs.RO, cs.CV");
  }
  const filters = groups.map(phrases);
  if (codes.length) filters.unshift("(" + codes.map((code) => `cat:${code}`).join(" OR ") + ")");
  if (!filters.length) throw new Error("请填写关键词或学科代码");
  const excluded = splitList(exclude);
  const query = filters.join(" AND ") + (excluded.length ? " ANDNOT " + phrases(excluded) : "");
  if (new TextEncoder().encode(query).length > 1600) throw new Error("检索词过多，请拆成两个订阅");
  return query;
}

function parseFeed(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("arXiv 返回格式异常");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const feed = doc.documentElement;
  if (feed.localName !== "feed" || doc.querySelector("parsererror")) throw new Error("未能读取 arXiv 返回的论文");
  // Only feed-level metadata can establish a successful empty search.
  const children = [...feed.children];
  const field = (name: string) => children.find(child => child.localName === name)?.textContent?.trim();
  const entries = children.filter(child => child.localName === "entry");
  const daily = /^https?:\/\/rss\.arxiv\.org\/atom\//.test(field("id") ?? "");
  const total = field("totalResults");
  const invalidTotal = total !== undefined && (!/^\d+$/.test(total) || Number(total) < entries.length);
  if (!daily && (invalidTotal || (!entries.length && total !== "0"))) {
    throw new Error("arXiv 返回数据不完整");
  }
  const papers = entries.map((entry) => {
    const value = (field: string) => entry.getElementsByTagNameNS("*", field)[0]?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const match = value("id").match(/^(?:https?:\/\/arxiv\.org\/abs\/|oai:arXiv\.org:)(.+?)(?:v(\d+))?$/);
    const title = value("title");
    const updated = daily ? value("published") : value("updated") || value("published");
    if (!match || !validId(match[1]) || !title || !Number.isFinite(Date.parse(updated))) {
      throw new Error("arXiv 无法解析该检索，请检查订阅条件");
    }
    const summary = value("summary");
    if (!daily && !summary) throw new Error("arXiv 返回数据不完整");
    const authors = daily ? [...entry.getElementsByTagNameNS("*", "creator")].map((creator) => creator.textContent?.trim()).filter(Boolean)
      : [...entry.getElementsByTagNameNS("*", "author")]
      .map((author) => author.getElementsByTagNameNS("*", "name")[0]?.textContent?.trim()).filter(Boolean);
    return {
      id: match[1], version: Number(match[2] ?? 1), title, updated,
      authors: authors.join(", "),
      summary: daily ? summary.replace(/^arXiv:\S+\s+Announce Type:\s*\S+\s+Abstract:\s*/i, "") : summary,
      category: entry.getElementsByTagNameNS("*", "primary_category")[0]?.getAttribute("term")
        ?? entry.getElementsByTagNameNS("*", "category")[0]?.getAttribute("term") ?? "",
    };
  });
  return { daily, papers };
}

export function parsePapers(xml: string): Paper[] {
  return parseFeed(xml).papers;
}

function newestVersions(papers: Paper[]) {
  const byId = new Map<string, Paper>();
  for (const paper of papers) {
    const existing = byId.get(paper.id);
    if (!existing || existing.version < paper.version) byId.set(paper.id, paper);
  }
  return [...byId.values()];
}

export function latestPapers(papers: Paper[]) {
  return newestVersions(papers).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
}

// Keep every keyword group, but allow shorter phrases in suggestions only.
export function relatedKeywords(keywords: string) {
  return keywords.replace(/[^,，、;；\n]+/g, (term) => term.trim().match(/\s+([a-z]{4,})$/i)?.[1] ?? term);
}

const normalize = (text: string) => " " + text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";

const relatedLimit = 5;

export function mergeRelated(topic: Subscription, fresh: Paper[], cached: Paper[]) {
  const since = Date.now() - topic.days * 86_400_000;
  const recent = cached.filter((paper) => Date.parse(paper.updated) >= since);
  return newestVersions([...fresh, ...recent]).slice(0, relatedLimit);
}

export function rankRelated(papers: Paper[], topic: Subscription) {
  const groups = topic.keywords.split("\n").map(splitList).filter((group) => group.length);
  // One score per group so a long list of synonyms cannot dominate the ranking.
  return latestPapers(papers).map((paper) => {
    const title = normalize(paper.title);
    const summary = normalize(paper.summary);
    const score = groups.reduce((sum, group) => sum + Math.max(...group.map((term) => {
      const exact = normalize(term);
      const shorter = normalize(relatedKeywords(term));
      return title.includes(exact) ? 5 : title.includes(shorter) ? 3
        : summary.includes(exact) ? 2 : summary.includes(shorter) ? 1 : 0;
    })), 0);
    return { paper, score };
  }).sort((a, b) => b.score - a.score).slice(0, relatedLimit).map(({ paper }) => paper);
}

// Daily category feeds have no keyword search. Keep OR within a line and AND between lines.
function filterDaily(papers: Paper[], topic: Subscription, related = false) {
  const keywords = related ? relatedKeywords(topic.keywords) : topic.keywords;
  const groups = keywords.split("\n").map(splitList).filter((group) => group.length)
    .map((group) => group.map(normalize));
  const excluded = splitList(topic.exclude).map(normalize);
  return papers.filter((paper) => {
    const title = normalize(paper.title);
    const summary = normalize(paper.summary);
    const matches = (phrase: string) => title.includes(phrase) || summary.includes(phrase);
    return groups.every((group) => group.some(matches)) && !excluded.some(matches);
  });
}

export async function fetchPapers(subscription: Subscription, cached: Paper[] = []) {
  const xml = await invoke<string>("fetch_arxiv_papers", {
    query: buildQuery(subscription), categories: splitList(subscription.categories),
  });
  const { daily, papers } = parseFeed(xml);
  const since = Date.now() - subscription.days * 86_400_000;
  const recent = (paper: Paper) => Date.parse(paper.updated) >= since;
  const candidates = papers.filter(recent);
  const matches = daily ? filterDaily(candidates, subscription) : candidates;
  const results = latestPapers(daily ? [...cached.filter(recent), ...matches] : matches).slice(0, 40);
  return {
    partial: daily,
    papers: results,
    related: daily && !results.length ? rankRelated(filterDaily(candidates, subscription, true), subscription) : undefined,
  };
}

export const suggestTopic = (request: string) => invoke<TopicDraft>("suggest_paper_topic", { request });

export async function explainPaper({ title, summary }: Paper, onPreview?: (part: Explanation) => void) {
  if (!onPreview) return invoke<Explanation>("explain_paper", { title, summary, updates: null });
  const updates = new Channel<Explanation>(onPreview);
  try {
    return await invoke<Explanation>("explain_paper", { title, summary, updates });
  } finally {
    // A late IPC update must not replace a finished result or a new attempt.
    updates.onmessage = () => {};
  }
}
