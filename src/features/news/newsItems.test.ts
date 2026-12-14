import { describe, expect, it } from "vitest";
import {
  curateCandidates,
  inferNewsTopic,
  interleaveNewsByTopic,
  isFreshAndClean,
  selectNewsItems,
  toDrafts,
  unwrapRedirectLink,
} from "./newsItems";
import { DEFAULT_NEWS_SOURCES } from "./sources";
import type { FetchedNewsItem, NewsFeedSource, NewsItem } from "./types";

function makeItem(overrides: Partial<FetchedNewsItem> = {}): FetchedNewsItem {
  return {
    title: "DeepSeek 发布新一代稀疏注意力架构",
    link: "https://example.com/1",
    source: "量子位",
    topic: "基模与AI",
    publishedAt: "2026-12-05T08:00:00.000Z",
    summary: null,
    ...overrides,
  };
}

describe("newsItems", () => {
  it("uses direct technical feeds, excludes promotions, and collapses reposts without AI", () => {
    expect(DEFAULT_NEWS_SOURCES.map((feed) => feed.source)).toContain("量子位");
    expect(DEFAULT_NEWS_SOURCES.some((feed) => /bing|arxiv|papers\./.test(feed.url))).toBe(false);
    const results = curateCandidates([
      makeItem({ title: "机器人企业完成融资" }),
      makeItem({ title: "开源模型大会报名", link: "https://example.com/ad" }),
      makeItem({ title: "开放机器人训练数据集", link: "https://example.com/original" }),
      makeItem({ title: "开放 机器人训练数据集！", link: "https://example.com/repost" }),
    ], DEFAULT_NEWS_SOURCES, { nowMs: Date.parse("2026-12-06T08:00:00Z") });
    expect(results.map((entry) => entry.title)).toEqual(["开放机器人训练数据集"]);
  });

  it("unwraps Bing redirect URLs and rewrites HF Daily Papers mirror links", () => {
    expect(
      unwrapRedirectLink(
        "https://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3A%2F%2Fwww.36kr.com%2Fp%2F12345",
      ),
    ).toBe("https://www.36kr.com/p/12345");
    expect(unwrapRedirectLink("https://tldr.takara.ai/p/2612.05382")).toBe(
      "https://huggingface.co/papers/2612.05382",
    );
    expect(unwrapRedirectLink("https://arxiv.org/abs/2612.06316v1")).toBe(
      "https://arxiv.org/abs/2612.06316v1",
    );
  });

  it("routes UAV/MAV and humanoid/robotics items to the right topics", () => {
    expect(
      inferNewsTopic(makeItem({
        title: "Agile Quadrotor Navigation in Cluttered Forests",
        source: "arXiv cs.RO",
        topic: "具身智能",
      })),
    ).toBe("低空经济");
    expect(
      inferNewsTopic(makeItem({
        title: "Whole-Body Control for Humanoid Loco-Manipulation via RL",
        source: "HF Papers",
        topic: "基模与AI",
      })),
    ).toBe("具身智能");
    expect(
      inferNewsTopic(makeItem({
        title: "Scaling Laws for Sparse Mixture-of-Experts",
        topic: "AI",
      })),
    ).toBe("基模与AI");
  });

  it("drops stale items older than 14 days and non-research noise", () => {
    const now = Date.parse("2026-12-05T12:00:00.000Z");
    expect(isFreshAndClean(makeItem({ publishedAt: "2026-12-04T00:00:00.000Z" }), now)).toBe(true);
    expect(isFreshAndClean(makeItem({ publishedAt: "2026-10-01T00:00:00.000Z" }), now)).toBe(false);
    expect(isFreshAndClean(makeItem({ publishedAt: null }), now)).toBe(true);
    expect(isFreshAndClean(makeItem({ title: "某高管炮轰对手并引发概念股涨停" }), now)).toBe(false);
    expect(isFreshAndClean(makeItem({ title: "涉无人机事件案被判有期徒刑" }), now)).toBe(false);
    expect(isFreshAndClean(makeItem({ title: "Video Friday: Awesome Robots" }), now)).toBe(false);
    expect(isFreshAndClean(makeItem({ title: "From Drone Data", summary: "In this episode of the Drone Radio Show" }), now)).toBe(false);
    expect(isFreshAndClean(makeItem({ title: "巴菲特遗产", summary: "要闻提示1.巴菲特遗产 2.DeepSeek" }), now)).toBe(false);
  });

  it("caps per-source flooding and interleaves topics in curateCandidates and toDrafts", () => {
    const now = Date.parse("2026-12-05T12:00:00.000Z");
    const sources: NewsFeedSource[] = [
      { url: "https://a.test/rss", source: "高频源", topic: "基模与AI" },
      { url: "https://b.test/rss", source: "arXiv cs.RO", topic: "具身智能" },
      { url: "https://c.test/rss", source: "DroneLife", topic: "低空经济" },
    ];
    const fetched: FetchedNewsItem[] = [
      makeItem({ title: "AI 快讯 1", link: "https://a.test/1", source: "高频源", topic: "基模与AI" }),
      makeItem({ title: "AI 快讯 2", link: "https://a.test/2", source: "高频源", topic: "基模与AI" }),
      makeItem({ title: "AI 快讯 3", link: "https://a.test/3", source: "高频源", topic: "基模与AI" }),
      makeItem({ title: "AI 快讯 4", link: "https://a.test/4", source: "高频源", topic: "基模与AI" }),
      makeItem({ title: "Humanoid WBC Policy", link: "https://b.test/1", source: "arXiv cs.RO", topic: "具身智能" }),
      makeItem({ title: "Autonomous UAV Mapping", link: "https://c.test/1", source: "DroneLife", topic: "低空经济" }),
    ];

    const curated = curateCandidates(fetched, sources, { maxPerSource: 2, nowMs: now });
    expect(curated.filter((item) => item.source === "高频源")).toHaveLength(2);
    expect(curated.slice(0, 3).map((item) => item.topic)).toEqual(["基模与AI", "具身智能", "低空经济"]);

    const drafts = toDrafts(curated, 6, 2);
    expect(drafts.slice(0, 3).map((item) => item.topic)).toEqual(["基模与AI", "具身智能", "低空经济"]);
  });

  it("normalizes legacy topics in selectNewsItems and interleaves cached NewsItems", () => {
    const fetched = [makeItem({ link: "https://tldr.takara.ai/p/2612.05382", topic: "AI" })];
    const selected = selectNewsItems(
      fetched,
      [{ link: "https://tldr.takara.ai/p/2612.05382", topic: "AI", summary: "稀疏架构降低推理开销。" }],
      6,
    );
    expect(selected[0].link).toBe("https://huggingface.co/papers/2612.05382");
    expect(selected[0].topic).toBe("基模与AI");

    const cached: NewsItem[] = [
      { id: "1", title: "A1", link: "https://a/1", source: "S", topic: "基模与AI", summary: null, publishedAt: null, fetchedDate: "2026-12-05", createdAt: "" },
      { id: "2", title: "A2", link: "https://a/2", source: "S", topic: "基模与AI", summary: null, publishedAt: null, fetchedDate: "2026-12-05", createdAt: "" },
      { id: "3", title: "E1", link: "https://e/1", source: "S", topic: "具身智能", summary: null, publishedAt: null, fetchedDate: "2026-12-05", createdAt: "" },
      { id: "4", title: "L1", link: "https://l/1", source: "S", topic: "低空经济", summary: null, publishedAt: null, fetchedDate: "2026-12-05", createdAt: "" },
    ];
    expect(interleaveNewsByTopic(cached, 3).map((item) => item.id)).toEqual(["1", "3", "4"]);
  });
});
