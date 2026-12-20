import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { localDateKey } from "../../shared/date";
import { BookmarksProvider } from "../bookmarks/BookmarksContext";
import type { Bookmark, BookmarksStore } from "../bookmarks/types";
import { NewsProvider } from "../news/NewsContext";
import type { NewsItem, NewsStore } from "../news/types";
import type { HomeStore } from "./HomeRepository";
import type { Prompt } from "../prompts/types";
import { StatusProvider } from "../status/StatusContext";
import type { DailyStatus, StatusStore } from "../status/types";
import { HomePage } from "./HomePage";


vi.mock("../../shared/aiService", () => ({ getAiServiceConfig: async () => ({ configured: true }) }));

vi.mock("../news/newsService", () => ({
  fetchNewsFeeds: vi.fn(),
  summarizeNewsItems: vi.fn(),
}));

const { fetchNewsFeeds, summarizeNewsItems } = await import("../news/newsService");
const mockedFetch = vi.mocked(fetchNewsFeeds);
const mockedSummarize = vi.mocked(summarizeNewsItems);

const bookmark: Bookmark = {
  id: "bookmark-1",
  url: "https://pytorch.org/docs",
  normalizedUrl: "https://pytorch.org/docs",
  title: "PyTorch 文档",
  description: "常用 API 参考",
  faviconUrl: null,
  folderId: null,
  folderName: null,
  tags: ["研究"],
  createdAt: "2026-08-20T00:00:00.000Z",
  updatedAt: "2026-08-22T00:00:00.000Z",
};

const prompt: Prompt = {
  id: "prompt-1",
  title: "论文摘要",
  content: "Summarize the following paper.",
  notes: "",
  isFavorite: true,
  tags: [],
  createdAt: "2026-08-20T00:00:00.000Z",
  updatedAt: "2026-08-23T00:00:00.000Z",
};

const cachedNews: NewsItem = {
  id: "news-1",
  title: "某公司发布新一代具身智能模型",
  link: "https://example.com/news/1",
  source: "量子位",
  topic: "具身智能",
  summary: "模型在真实机器人上完成了连续操作任务。",
  publishedAt: "2026-12-05T01:00:00.000Z",
  fetchedDate: localDateKey(),
  createdAt: "2026-12-05T02:00:00.000Z",
};

const cachedLowAltitudeNews: NewsItem = {
  id: "news-2",
  title: "端到端视觉导航无人机完成复杂林间高速穿越",
  link: "https://example.com/news/2",
  source: "arXiv cs.RO",
  topic: "低空经济",
  summary: "利用稀疏深度流实现低延迟避障规划。",
  publishedAt: "2026-12-05T02:00:00.000Z",
  fetchedDate: localDateKey(),
  createdAt: "2026-12-05T02:30:00.000Z",
};

function createBookmarksStore(): BookmarksStore {
  return {
    listBookmarks: vi.fn().mockResolvedValue([bookmark]),
    listFolders: vi.fn().mockResolvedValue([]),
    createBookmark: vi.fn().mockResolvedValue(undefined),
    createFolder: vi.fn().mockResolvedValue("folder-new"),
    renameFolder: vi.fn().mockResolvedValue(undefined),
    updateBookmark: vi.fn().mockResolvedValue(undefined),
    updateBookmarkMetadata: vi.fn().mockResolvedValue(undefined),
    deleteBookmark: vi.fn().mockResolvedValue(undefined),
    deleteFolder: vi.fn().mockResolvedValue(undefined),
    moveBookmark: vi.fn().mockResolvedValue(undefined),
    moveFolder: vi.fn().mockResolvedValue(undefined),
    importBookmarks: vi.fn().mockResolvedValue({ importedCount: 0, updatedCount: 0, skippedCount: 0, enrichmentTargets: [] }),
    searchBookmarks: vi.fn().mockResolvedValue([]),
    countExistingBookmarks: vi.fn().mockResolvedValue(0),
  };
}

function createNewsStore(cached: NewsItem[] = []): NewsStore {
  return {
    listNews: vi.fn().mockResolvedValue(cached),
    replaceNews: vi.fn().mockResolvedValue(undefined),
    pruneNews: vi.fn().mockResolvedValue(undefined),
  };
}

function createStatusStore(initial: DailyStatus | null = null): StatusStore {
  return {
    getStatus: vi.fn().mockResolvedValue(initial),
    saveStatus: vi.fn().mockResolvedValue(undefined),
  };
}

function renderHome(options: {
  recent?: HomeStore["recent"];
  bookmarks?: BookmarksStore;
  news?: NewsStore;
  status?: StatusStore;
} = {}) {
  const home: HomeStore = {
    recent: options.recent ?? (async () => [
      { ...prompt, kind: "prompt", detail: "提示词", action: prompt.content },
      { ...bookmark, kind: "bookmark", detail: "未归档", action: bookmark.url },
      { id: "s", kind: "skill", title: "代码审阅", detail: "技能库", action: "", updatedAt: prompt.updatedAt },
    ]),
    pinned: async () => [],
    savedUrls: async () => [],
    counts: async () => ({ unfiled: 1, untagged: 1 }),
  };
  const bookmarks = options.bookmarks ?? createBookmarksStore();
  const news = options.news ?? createNewsStore([cachedNews]);
  const status = options.status ?? createStatusStore();
  render(
    <MemoryRouter>
      <BrowserPreferenceProvider>
        <BookmarksProvider repository={bookmarks}>
          <NewsProvider repository={news}>
            <StatusProvider repository={status}><HomePage repository={home} /></StatusProvider>
          </NewsProvider>
        </BookmarksProvider>
      </BrowserPreferenceProvider>
    </MemoryRouter>,
  );
  return { bookmarks, news, status };
}

describe("HomePage", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key === "fangcun:home:options" ? JSON.stringify({ news: true, status: true, ai: true }) : null,
      setItem: vi.fn(), removeItem: vi.fn(),
    });
    mockedFetch.mockReset();
    mockedSummarize.mockReset();
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it("starts with local actions and does not request feeds or AI by default", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
    const { news } = renderHome({ recent: async () => [], news: createNewsStore() });
    expect(await screen.findByRole("link", { name: "导入浏览器书签" })).toHaveAttribute("href", "/bookmarks?import=1");
    expect(screen.getByRole("link", { name: "导入技能" })).toHaveAttribute("href", "/skills?import=1");
    expect(screen.getByRole("link", { name: "写一条提示词" })).toHaveAttribute("href", "/prompts?new=1");
    expect(news.listNews).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "每日简报" }));
    await waitFor(() => expect(news.listNews).toHaveBeenCalled());
    expect(mockedFetch).not.toHaveBeenCalled();
    expect(mockedSummarize).not.toHaveBeenCalled();
  });

  it("shows the reset tracker with older preferences and can hide just its homepage entry", async () => {
    const user = userEvent.setup();
    renderHome();
    expect(await screen.findByRole("link", { name: /额度重置提醒/ })).toHaveAttribute("href", "/tools/reset-alerts");
    await user.click(screen.getByRole("button", { name: "自定义首页" }));
    await user.click(screen.getByRole("checkbox", { name: "显示额度重置提醒" }));
    expect(screen.queryByRole("link", { name: /额度重置提醒/ })).toBeNull();
    expect(localStorage.setItem).toHaveBeenCalledWith("fangcun:home:options", expect.stringContaining('"resets":false'));
    expect(screen.getByRole("checkbox", { name: "显示每日简报" })).toBeChecked();
  });

  it("links recent skills and copies prompt contents directly", async () => {
    const user = userEvent.setup();
    renderHome();
    expect(await screen.findByRole("link", { name: /代码审阅/ })).toHaveAttribute("href", "/skills/s");
    await user.click(screen.getByRole("button", { name: "复制 论文摘要" }));
    expect(await navigator.clipboard.readText()).toBe(prompt.content);
    expect(screen.getByRole("link", { name: /未标记提示词/ })).toHaveAttribute("href", "/prompts?untagged=1");
  });

  it("keeps the briefing and status independently accessible when both are open", async () => {
    const user = userEvent.setup();
    const { news } = renderHome({ news: createNewsStore([cachedNews, cachedLowAltitudeNews]) });
    const statusToggle = screen.getByRole("button", { name: "今日状态" });
    const newsToggle = screen.getByRole("button", { name: "每日简报" });
    await screen.findByText(cachedLowAltitudeNews.title);
    await user.click(screen.getByRole("tab", { name: "低空经济" }));
    await user.click(screen.getByRole("button", { name: "看论文" }));
    await user.click(statusToggle);
    expect(screen.queryByRole("region", { name: "今日状态" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "每日简报" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "低空经济", selected: true })).toBeVisible();
    expect(news.listNews).toHaveBeenCalledTimes(1);
    await user.click(statusToggle);
    await user.click(newsToggle);
    expect(screen.getByLabelText("今日状态描述")).toHaveValue("看论文");
    expect(screen.queryByRole("complementary", { name: "每日简报" })).toBeNull();
    expect(mockedFetch).not.toHaveBeenCalled();
    expect(mockedSummarize).not.toHaveBeenCalled();
  });

  it("shows recent material, inbox counts, cached news and today's status", async () => {
    const status = createStatusStore({
      date: localDateKey(), emoji: "😊", words: "专注 写代码", updatedAt: "2026-12-05T02:00:00.000Z",
    });
    renderHome({ status });

    expect(await screen.findByText("论文摘要")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /论文摘要/ })).toHaveAttribute("href", "/prompts?open=prompt-1");
    expect(screen.getByRole("link", { name: /PyTorch 文档/ })).toHaveAttribute("href", "/bookmarks?edit=bookmark-1");
    expect(screen.getByText("1 条未归档书签")).toBeInTheDocument();
    expect(screen.getByText("1 条未标记提示词")).toBeInTheDocument();
    expect(screen.getByText("某公司发布新一代具身智能模型")).toBeInTheDocument();
    expect(screen.getByText("模型在真实机器人上完成了连续操作任务。")).toBeInTheDocument();
    expect(screen.getByLabelText("今日状态描述")).toHaveValue("专注 写代码");
    expect(screen.queryByText("日记")).not.toBeInTheDocument();
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it("refreshes news from feeds and keeps the AI summaries", async () => {
    const user = userEvent.setup();
    const news = createNewsStore();
    news.listNews = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([cachedNews]);
    mockedFetch.mockResolvedValue([
      {
        title: "某公司发布新一代具身智能模型",
        link: "https://example.com/news/1",
        source: "量子位",
        topic: "基模与AI",
        publishedAt: new Date().toISOString(),
        summary: null,
      },
    ]);
    mockedSummarize.mockResolvedValue([
      { link: "https://example.com/news/1", topic: "具身智能", summary: "模型在真实机器人上完成了连续操作任务。" },
    ]);
    renderHome({ news });

    await user.click(await screen.findByRole("button", { name: "刷新新闻" }));

    await waitFor(() => expect(news.replaceNews).toHaveBeenCalled());
    const [date, drafts] = vi.mocked(news.replaceNews).mock.calls[0];
    expect(date).toBe(localDateKey());
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      title: "某公司发布新一代具身智能模型",
      link: "https://example.com/news/1",
      source: "量子位",
      topic: "具身智能",
      summary: "模型在真实机器人上完成了连续操作任务。",
    });
    expect(await screen.findByText("模型在真实机器人上完成了连续操作任务。")).toBeInTheDocument();
  });

  it("expands the paper tracker inline without enabling the daily briefing", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
    renderHome();
    await userEvent.click(await screen.findByRole("button", { name: "论文追踪" }));
    expect(screen.getByRole("region", { name: "论文追踪" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "新建订阅" })).toBeVisible();
    expect(screen.getByRole("button", { name: "每日简报" })).toHaveAttribute("aria-expanded", "false");
    expect(mockedFetch).not.toHaveBeenCalled();
    expect(mockedSummarize).not.toHaveBeenCalled();
  });

  it("preserves a draft and the news preference when switching home panels", async () => {
    const user = userEvent.setup();
    renderHome();
    const tracker = await screen.findByRole("button", { name: "论文追踪" });
    const briefing = screen.getByRole("button", { name: "每日简报" });
    await user.click(tracker);
    await user.type(screen.getByLabelText("订阅名称"), "具身智能");
    expect(screen.queryByRole("tablist", { name: "简报分类" })).toBeNull();
    await user.click(briefing);
    expect(screen.getByRole("tablist", { name: "简报分类" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "论文追踪" })).toBeNull();
    await user.click(tracker);
    expect(screen.getByLabelText("订阅名称")).toHaveValue("具身智能");
    expect(localStorage.setItem).not.toHaveBeenCalledWith("fangcun:home:options", expect.anything());
  });

  it.each([true, false])("does not backfill articles rejected by AI (selection %s)", async (keepOne) => {
    const news = createNewsStore();
    const first = { ...cachedNews, topic: "具身智能", publishedAt: new Date().toISOString() };
    const other = { ...first, title: "开源一个不相关的模型", link: "https://example.com/other" };
    mockedFetch.mockResolvedValue([first, other]);
    mockedSummarize.mockResolvedValue(keepOne ? [{ link: first.link, topic: "具身智能", summary: "仅保留第一条。" }] : []);
    renderHome({ news });
    await userEvent.click(await screen.findByRole("button", { name: "刷新新闻" }));
    await waitFor(() => expect(news.replaceNews).toHaveBeenCalled());
    const drafts = vi.mocked(news.replaceNews).mock.calls[0][1];
    expect(drafts.map((entry) => entry.link)).toEqual(keepOne ? [first.link] : []);
  });

  it("falls back to raw titles when AI summarization is unavailable", async () => {
    const user = userEvent.setup();
    const news = createNewsStore();
    news.listNews = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([
      { ...cachedNews, summary: null, topic: "基模与AI" },
    ]);
    mockedFetch.mockResolvedValue([
      {
        title: "某公司发布新一代具身智能模型",
        link: "https://example.com/news/1",
        source: "量子位",
        topic: "基模与AI",
        publishedAt: null,
        summary: null,
      },
    ]);
    mockedSummarize.mockRejectedValue(new Error("未配置 AI 服务"));
    renderHome({ news });

    await user.click(await screen.findByRole("button", { name: "刷新新闻" }));

    expect(await screen.findByText("AI 摘要暂不可用，当前显示原始导语")).toBeInTheDocument();
    expect(screen.getByText("某公司发布新一代具身智能模型")).toBeInTheDocument();
  });

  it("filters daily briefing items by topic tabs", async () => {
    const user = userEvent.setup();
    const news = createNewsStore([cachedNews, cachedLowAltitudeNews]);
    renderHome({ news });

    expect(await screen.findByText("某公司发布新一代具身智能模型")).toBeInTheDocument();
    expect(screen.getByText("端到端视觉导航无人机完成复杂林间高速穿越")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "低空经济" }));
    expect(screen.getByText("端到端视觉导航无人机完成复杂林间高速穿越")).toBeInTheDocument();
    expect(screen.queryByText("某公司发布新一代具身智能模型")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "基模与AI" }));
    expect(screen.getByText("「基模与AI」方向今天暂无更新。")).toBeInTheDocument();
  });

  it("saves a briefing item directly to Fangcun bookmarks", async () => {
    const user = userEvent.setup();
    const { bookmarks } = renderHome({ news: createNewsStore([cachedNews]) });

    const saveButton = await screen.findByRole("button", {
      name: "存入书签：某公司发布新一代具身智能模型",
    });
    await user.click(saveButton);

    await waitFor(() =>
      expect(bookmarks.createBookmark).toHaveBeenCalledWith({
        url: "https://example.com/news/1",
        title: "某公司发布新一代具身智能模型",
        description: "模型在真实机器人上完成了连续操作任务。",
        faviconUrl: "",
        folderName: "",
        tags: ["具身智能"],
      }),
    );
    expect(await screen.findByRole("button", { name: "已存入书签" })).toBeDisabled();
  });

  describe("跨午夜的今日状态", () => {
    const before = new Date(2026, 11, 20, 23, 59, 57);
    const after = new Date(2026, 11, 21, 0, 1, 7);
    const words = () => screen.getByLabelText("今日状态描述");
    const nextStatus = { date: "2026-12-21", emoji: "🌲", words: "今日已存", updatedAt: "" };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(before);
    });
    afterEach(() => { vi.useRealTimers(); });

    it("没有重新渲染或收到唤醒事件时，首个快捷状态仍按点击时的本地日期写入", async () => {
      const { status } = renderHome();
      fireEvent.click(screen.getByRole("button", { name: "调策略" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "🤖", "调策略"));
      vi.setSystemTime(after);
      fireEvent.click(screen.getByRole("button", { name: "专注开发" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenLastCalledWith("2026-12-21", "💻", "专注开发"));
      expect(words()).toHaveValue("专注开发");
      expect(words().closest("[data-unsaved]")).toBeNull();
    });

    it("无需操作，午夜切换日期和已有状态", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(before);
      const status = createStatusStore();
      vi.mocked(status.getStatus).mockResolvedValueOnce(null).mockResolvedValueOnce(nextStatus);
      renderHome({ status });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(status.getStatus).toHaveBeenLastCalledWith("2026-12-20");
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(status.getStatus).toHaveBeenLastCalledWith("2026-12-21");
      expect(words()).toHaveValue("今日已存");
      expect(status.saveStatus).not.toHaveBeenCalled();
    });

    it("恢复窗口后，延迟到达的昨日读取不会覆盖今天", async () => {
      const status = createStatusStore(nextStatus);
      let resolve!: (value: DailyStatus) => void;
      vi.mocked(status.getStatus).mockReturnValueOnce(new Promise(done => { resolve = done; }));
      renderHome({ status });
      vi.setSystemTime(after);
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(words()).toHaveValue("今日已存"));
      await act(async () => resolve({ ...nextStatus, date: "2026-12-20", words: "昨日已存" }));
      expect(words()).toHaveValue("今日已存");
    });

    it("迟到的保存完成不清除昨日新草稿，今日读取后仍可明确保存回原日", async () => {
      const status = createStatusStore(nextStatus);
      vi.mocked(status.getStatus).mockResolvedValueOnce(null);
      let resolve!: () => void;
      vi.mocked(status.saveStatus).mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
      renderHome({ status });
      fireEvent.click(screen.getByRole("button", { name: "调策略" }));
      fireEvent.change(words(), { target: { value: "手写旧稿" } });
      vi.setSystemTime(after);
      fireEvent.blur(words());
      await act(async () => resolve());
      await waitFor(() => expect(words()).toHaveValue("今日已存"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/手写旧稿/)).toBeVisible();
      expect(words().closest("[data-unsaved]")).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "保存到 2026-12-20" }));
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
      expect(status.saveStatus).toHaveBeenLastCalledWith("2026-12-20", "🤖", "手写旧稿");
      expect(words()).toHaveValue("今日已存");
    });

    it("昨日写入失败可重试，今日仍能独立保存", async () => {
      const status = createStatusStore();
      let reject!: (value: Error) => void;
      vi.mocked(status.saveStatus).mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail; }));
      renderHome({ status });
      fireEvent.click(screen.getByRole("button", { name: "调策略" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledTimes(1));
      vi.setSystemTime(after);
      fireEvent(document, new Event("visibilitychange"));
      fireEvent.click(screen.getByRole("button", { name: "专注开发" }));
      await act(async () => reject(new Error("busy")));
      expect(await screen.findByText(/状态没有保存，请重试/)).toBeVisible();
      expect(status.saveStatus).toHaveBeenLastCalledWith("2026-12-21", "💻", "专注开发");
      expect(words()).toHaveValue("专注开发");
      expect(words().closest("[data-unsaved]")).not.toBeNull();
    });

    it("今日读取未返回前点击表情，不会用空串覆盖今日已存文字", async () => {
      const status = createStatusStore();
      let resolveRead!: (value: DailyStatus | null) => void;
      vi.mocked(status.getStatus).mockReturnValueOnce(new Promise(done => { resolveRead = done; }));
      renderHome({ status });

      fireEvent.click(screen.getByRole("button", { name: "选择今日状态表情" }));
      fireEvent.click(screen.getByRole("button", { name: "设为今日状态 😊" }));
      await act(async () => { await Promise.resolve(); });

      expect(status.saveStatus).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /当前是 😊/ })).toBeVisible();
      expect(words().closest("[data-unsaved]")).not.toBeNull();

      await act(async () => resolveRead({ date: "2026-12-20", emoji: "🌲", words: "今日已存文字", updatedAt: "" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "😊", "今日已存文字"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(words()).toHaveValue("今日已存文字");
      expect(screen.getByRole("button", { name: /当前是 😊/ })).toBeVisible();
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("今日读取未返回前点击快捷状态，读取返回后保留已存自定义表情", async () => {
      const status = createStatusStore();
      let resolveRead!: (value: DailyStatus | null) => void;
      vi.mocked(status.getStatus).mockReturnValueOnce(new Promise(done => { resolveRead = done; }));
      renderHome({ status });

      fireEvent.click(screen.getByRole("button", { name: "专注开发" }));
      await act(async () => { await Promise.resolve(); });

      expect(status.saveStatus).not.toHaveBeenCalled();
      expect(words()).toHaveValue("专注开发");
      expect(words().closest("[data-unsaved]")).not.toBeNull();

      await act(async () => resolveRead({ date: "2026-12-20", emoji: "🌲", words: "旧文字", updatedAt: "" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "🌲", "专注开发"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: /当前是 🌲/ })).toBeVisible();
      expect(words()).toHaveValue("专注开发");
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("今日读取未返回前先选预设表情再点快捷状态，不会回退到数据库旧自定义表情", async () => {
      const status = createStatusStore();
      let resolveRead!: (value: DailyStatus | null) => void;
      vi.mocked(status.getStatus).mockReturnValueOnce(new Promise(done => { resolveRead = done; }));
      renderHome({ status });

      fireEvent.click(screen.getByRole("button", { name: "选择今日状态表情" }));
      fireEvent.click(screen.getByRole("button", { name: "设为今日状态 🤖" }));
      fireEvent.click(screen.getByRole("button", { name: "专注开发" }));
      await act(async () => { await Promise.resolve(); });

      expect(status.saveStatus).not.toHaveBeenCalled();

      await act(async () => resolveRead({ date: "2026-12-20", emoji: "🌲", words: "旧文字", updatedAt: "" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "💻", "专注开发"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: /当前是 💻/ })).toBeVisible();
      expect(words()).toHaveValue("专注开发");
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("今日读取失败后点击表情，不写回未知空文字，重试读取后合并并保存", async () => {
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockRejectedValueOnce(new Error("sqlite busy"))
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "数据库原有文字", updatedAt: "" });
      renderHome({ status });

      expect(await screen.findByText("今日状态读取失败")).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: "选择今日状态表情" }));
      fireEvent.click(screen.getByRole("button", { name: "设为今日状态 😊" }));
      await act(async () => { await Promise.resolve(); });

      expect(status.saveStatus).not.toHaveBeenCalled();
      expect(screen.getByText("已保留当前操作，重新读取后自动合并保存")).toBeVisible();
      expect(screen.getByRole("button", { name: /当前是 😊/ })).toBeVisible();
      expect(words().closest("[data-unsaved]")).not.toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "重新读取" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "😊", "数据库原有文字"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(words()).toHaveValue("数据库原有文字");
      expect(screen.queryByText("今日状态读取失败")).toBeNull();
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("今日读取失败后输入文字并失焦，保留输入且重试后合并已存表情并保存", async () => {
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockRejectedValueOnce(new Error("sqlite busy"))
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "旧文字", updatedAt: "" });
      renderHome({ status });

      expect(await screen.findByText("今日状态读取失败")).toBeVisible();

      fireEvent.change(words(), { target: { value: "新写的状态" } });
      fireEvent.blur(words());

      expect(status.saveStatus).not.toHaveBeenCalled();
      expect(words()).toHaveValue("新写的状态");
      expect(words().closest("[data-unsaved]")).not.toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "重新读取" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "🌲", "新写的状态"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(words()).toHaveValue("新写的状态");
      expect(screen.getByRole("button", { name: /当前是 🌲/ })).toBeVisible();
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("跨午夜后在今日读取返回前立即输入文字，保留输入并合并今日已存表情", async () => {
      const status = createStatusStore();
      let resolveToday!: (value: DailyStatus | null) => void;
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🤖", words: "昨日状态", updatedAt: "" })
        .mockReturnValueOnce(new Promise(done => { resolveToday = done; }));
      renderHome({ status });

      await waitFor(() => expect(words()).toHaveValue("昨日状态"));

      vi.setSystemTime(after);
      fireEvent.focus(words());
      await waitFor(() => expect(status.getStatus).toHaveBeenCalledWith("2026-12-21"));

      fireEvent.change(words(), { target: { value: "跨日新输入" } });
      fireEvent.blur(words());

      expect(status.saveStatus).not.toHaveBeenCalled();
      expect(words()).toHaveValue("跨日新输入");

      await act(async () => resolveToday({ date: "2026-12-21", emoji: "🌲", words: "今日原有文字", updatedAt: "" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-21", "🌲", "跨日新输入"));
      expect(status.saveStatus).toHaveBeenCalledTimes(1);
      expect(words()).toHaveValue("跨日新输入");
      expect(screen.getByRole("button", { name: /当前是 🌲/ })).toBeVisible();
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("跨午夜未触发刷新前直接输入文字，归属今日且不污染昨日", async () => {
      const status = createStatusStore();
      let resolveToday!: (value: DailyStatus | null) => void;
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🤖", words: "昨日状态", updatedAt: "" })
        .mockReturnValueOnce(new Promise(done => { resolveToday = done; }));
      renderHome({ status });

      await waitFor(() => expect(words()).toHaveValue("昨日状态"));

      vi.setSystemTime(after);
      fireEvent.change(words(), { target: { value: "零点直输" } });
      fireEvent.blur(words());

      await waitFor(() => expect(status.getStatus).toHaveBeenCalledWith("2026-12-21"));
      expect(screen.queryByText(/2026-12-20/)).toBeNull();
      expect(status.saveStatus).not.toHaveBeenCalled();

      await act(async () => resolveToday({ date: "2026-12-21", emoji: "🌲", words: "今日原有文字", updatedAt: "" }));

      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-21", "🌲", "零点直输"));
      expect(words()).toHaveValue("零点直输");
      expect(screen.getByRole("heading", { name: /2026年12月21日/ })).toBeVisible();
    });

    it("昨日慢写入阻塞时今日仍可独立保存，昨日写入迟到完成后不覆盖今日界面", async () => {
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "昨日已存", updatedAt: "" })
        .mockResolvedValueOnce(nextStatus);
      let resolveYesterdaySave!: () => void;
      vi.mocked(status.saveStatus)
        .mockReturnValueOnce(new Promise<void>(done => { resolveYesterdaySave = done; }))
        .mockResolvedValueOnce(undefined);
      renderHome({ status });

      await waitFor(() => expect(words()).toHaveValue("昨日已存"));
      fireEvent.click(screen.getByRole("button", { name: "专注开发" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "🌲", "专注开发"));

      vi.setSystemTime(after);
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(words()).toHaveValue("今日已存"));

      fireEvent.click(screen.getByRole("button", { name: "调策略" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-21", "🌲", "调策略"));
      expect(words()).toHaveValue("调策略");

      await act(async () => resolveYesterdaySave());
      expect(words()).toHaveValue("调策略");
      expect(screen.getByRole("heading", { name: /2026年12月21日/ })).toBeVisible();
      await waitFor(() => expect(words().closest("[data-unsaved]")).toBeNull());
    });

    it("昨日读取迟到失败不会污染今日视图或弹出今日读取失败", async () => {
      const status = createStatusStore(nextStatus);
      let rejectYesterday!: (err: Error) => void;
      vi.mocked(status.getStatus).mockReturnValueOnce(new Promise((_, fail) => { rejectYesterday = fail; }));
      renderHome({ status });

      vi.setSystemTime(after);
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(words()).toHaveValue("今日已存"));

      await act(async () => rejectYesterday(new Error("late read fail")));
      expect(words()).toHaveValue("今日已存");
      expect(screen.queryByText("今日状态读取失败")).toBeNull();
    });

    it("昨日读取失败后仅选表情并跨午夜，昨日草稿可重试读取合并保存且不影响今日", async () => {
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockRejectedValueOnce(new Error("busy"))
        .mockResolvedValueOnce(nextStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "昨日数据库文字", updatedAt: "" });
      renderHome({ status });

      expect(await screen.findByText("今日状态读取失败")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "选择今日状态表情" }));
      fireEvent.click(screen.getByRole("button", { name: "设为今日状态 😊" }));
      await act(async () => { await Promise.resolve(); });
      expect(status.saveStatus).not.toHaveBeenCalled();

      vi.setSystemTime(after);
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(words()).toHaveValue("今日已存"));
      expect(screen.queryByText("今日状态读取失败")).toBeNull();
      expect(screen.getByText(/2026-12-20 · 😊 · 读取失败，重试后保存/)).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: "重新读取并保存到 2026-12-20" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-20", "😊", "昨日数据库文字"));
      await waitFor(() => expect(screen.queryByText(/2026-12-20/)).toBeNull());
      expect(words()).toHaveValue("今日已存");
      expect(words().closest("[data-unsaved]")).toBeNull();
    });

    it("跨年（12月31日至次年1月1日）切换日期标题并独立保存两年记录", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 58));
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ date: "2027-01-01", emoji: "🎉", words: "新年第一天", updatedAt: "" });
      renderHome({ status });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });

      fireEvent.click(screen.getByRole("button", { name: "调策略" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(status.saveStatus).toHaveBeenCalledWith("2026-12-31", "🤖", "调策略");
      expect(screen.getByRole("heading", { name: /2026年12月31日/ })).toBeVisible();

      await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
      expect(status.getStatus).toHaveBeenLastCalledWith("2027-01-01");
      expect(screen.getByRole("heading", { name: /2027年1月1日/ })).toBeVisible();
      expect(words()).toHaveValue("新年第一天");

      fireEvent.click(screen.getByRole("button", { name: "专注开发" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(status.saveStatus).toHaveBeenLastCalledWith("2027-01-01", "🎉", "专注开发");
    });

    it("模拟休眠冻结与唤醒（freeze/resume/visibilitychange/pageshow）后切换到新日期并正确写入", async () => {
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "昨日已存", updatedAt: "" })
        .mockResolvedValueOnce(nextStatus);
      renderHome({ status });
      await waitFor(() => expect(words()).toHaveValue("昨日已存"));

      fireEvent(window, new Event("blur"));
      fireEvent(document, new Event("visibilitychange"));
      fireEvent(document, new Event("freeze"));
      vi.setSystemTime(after);
      fireEvent(document, new Event("resume"));
      fireEvent(document, new Event("visibilitychange"));
      fireEvent(window, new Event("pageshow"));

      await waitFor(() => expect(words()).toHaveValue("今日已存"));
      expect(screen.getByRole("heading", { name: /2026年12月21日/ })).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "调策略" }));
      await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith("2026-12-21", "🌲", "调策略"));
    });

    it("无唤醒事件时，定时复查兜底可捕获静默休眠或时区切换导致的跨日", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(new Date(2026, 11, 20, 14, 0, 0));
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "旧时区记录", updatedAt: "" })
        .mockResolvedValueOnce({ date: "2026-12-21", emoji: "🌅", words: "新时区记录", updatedAt: "" });
      renderHome({ status });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(words()).toHaveValue("旧时区记录");

      // 模拟跨时区（距原本地午夜仍有 10 小时，但本地日期已变为 12-21）且无窗口事件
      vi.setSystemTime(new Date(2026, 11, 21, 3, 0, 0));
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(status.getStatus).toHaveBeenLastCalledWith("2026-12-21");
      expect(words()).toHaveValue("新时区记录");
    });

    it("跨午夜后先触发鼠标按下再点击其他按钮，仍可靠读取今日状态（避免 impure render 跳过 effect）", async () => {
      const status = createStatusStore();
      vi.mocked(status.getStatus)
        .mockResolvedValueOnce({ date: "2026-12-20", emoji: "🌲", words: "昨日已存", updatedAt: "" })
        .mockResolvedValueOnce(nextStatus);
      renderHome({ status });
      await waitFor(() => expect(words()).toHaveValue("昨日已存"));

      vi.setSystemTime(after);
      const layoutBtn = screen.getByRole("button", { name: "自定义首页" });
      fireEvent.pointerDown(layoutBtn);
      fireEvent.mouseDown(layoutBtn);
      await act(async () => { await Promise.resolve(); });
      fireEvent.click(layoutBtn);

      await waitFor(() => expect(status.getStatus).toHaveBeenCalledWith("2026-12-21"));
      await waitFor(() => expect(words()).toHaveValue("今日已存"));
      expect(screen.getByRole("heading", { name: /2026年12月21日/ })).toBeVisible();
    });
  });

  it("saves today's status with an emoji and a few words", async () => {
    const user = userEvent.setup();
    const { status } = renderHome();

    await user.click(await screen.findByRole("button", { name: "选择今日状态表情" }));
    await user.click(screen.getByRole("button", { name: "设为今日状态 😊" }));
    await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith(localDateKey(), "😊", ""));

    const words = screen.getByLabelText("今日状态描述");
    await user.type(words, "专注 写代码");
    await user.tab();

    await waitFor(() => expect(status.saveStatus).toHaveBeenLastCalledWith(localDateKey(), "😊", "专注 写代码"));
  });

  it("lets users apply a one-click status preset and keeps presets visible after picking a custom emoji", async () => {
    const user = userEvent.setup();
    const { status } = renderHome();

    await user.click(await screen.findByRole("button", { name: /调策略/ }));
    await waitFor(() => expect(status.saveStatus).toHaveBeenCalledWith(localDateKey(), "🤖", "调策略"));
    expect(screen.getByLabelText("今日状态描述")).toHaveValue("调策略");

    await user.click(screen.getByRole("button", { name: /更换今日状态表情/ }));
    await user.click(screen.getByRole("button", { name: "设为今日状态 😊" }));
    expect(screen.getByRole("button", { name: /专注开发/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /专注开发/ }));
    await waitFor(() => expect(status.saveStatus).toHaveBeenLastCalledWith(localDateKey(), "😊", "专注开发"));
  });

  it("asks for an emoji before saving words", async () => {
    const user = userEvent.setup();
    const { status } = renderHome();

    const words = await screen.findByLabelText("今日状态描述");
    await user.type(words, "有点累");
    await user.tab();

    expect(await screen.findByText("先选一个表情")).toBeInTheDocument();
    expect(status.saveStatus).not.toHaveBeenCalled();
    expect(words.closest('[data-unsaved="true"]')).not.toBeNull();
    const ask = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", ask);
    await user.click(screen.getByRole("button", { name: "快速添加" }));
    await user.click(screen.getByRole("button", { name: "提示词" }));
    expect(ask).toHaveBeenCalledOnce();
    expect(words).toHaveValue("有点累");
  });

  it("今日状态写入失败可继续编辑，保存成功才解除离开保护", async () => {
    const status = createStatusStore();
    vi.mocked(status.saveStatus).mockRejectedValueOnce(new Error("busy"));
    const user = userEvent.setup();
    renderHome({ status });
    await user.click(await screen.findByRole("button", { name: /调策略/ }));
    expect(await screen.findByText("状态没有保存，请重试")).toBeVisible();
    const words = screen.getByLabelText("今日状态描述");
    expect(words.closest('[data-unsaved="true"]')).not.toBeNull();
    await user.type(words, "中{Enter}");
    await waitFor(() => expect(words.closest('[data-unsaved="true"]')).toBeNull());
    expect(status.saveStatus).toHaveBeenLastCalledWith(localDateKey(), "🤖", "调策略中");
  });

  it("returns focus to quick add when its menu is dismissed", async () => {
    const user = userEvent.setup();
    renderHome();
    const trigger = await screen.findByRole("button", { name: "快速添加" });
    await user.click(trigger);
    expect(screen.getByRole("button", { name: "书签" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("opens global search", async () => {
    const user = userEvent.setup();
    const openSearch = vi.fn();
    window.addEventListener("fangcun:open-search", openSearch);
    renderHome();

    await user.click(await screen.findByRole("button", { name: /搜索资料、工具和设置/ }));
    expect(openSearch).toHaveBeenCalledOnce();
    window.removeEventListener("fangcun:open-search", openSearch);
  });
});

it("兼容旧偏好，首页置顶工具与实际模块顺序可用键盘调整和重置", async () => {
  const user = userEvent.setup();
  const store = new Map([
    ["fangcun:tools:pinned", '["qr","missing","qr","time"]'],
    ["fangcun:home:order", '["recent","pinned","invalid","recent"]'],
    ["fangcun:home:options", '{"resets":false}'],
  ]);
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k), setItem: (k: string, v: string) => store.set(k, v) });
  try {
    renderHome();
    const recent = await screen.findByRole("region", { name: "最近更改" });
    const pins = screen.getByRole("navigation", { name: "置顶工具" });
    expect(screen.getByRole("link", { name: "二维码" })).toHaveAttribute("href", "/tools/qr");
    expect(recent.compareDocumentPosition(pins) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "自定义首页" }));
    const up = screen.getByRole("button", { name: "上移置顶工具" });
    up.focus();
    await user.keyboard("{Enter}");
    expect(up).toHaveFocus();
    expect(pins.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(JSON.parse(store.get("fangcun:home:order")!)).toEqual(["pinned", "recent", "resets", "panels"]);
    await user.click(screen.getByRole("button", { name: "恢复默认顺序" }));
    expect(JSON.parse(store.get("fangcun:home:order")!)[0]).toBe("resets");
    expect(screen.queryByRole("link", { name: /额度重置提醒/ })).toBeNull();
    await user.click(screen.getByLabelText("显示工具箱中已置顶的工具"));
    expect(pins).not.toBeInTheDocument();
    expect(store.get("fangcun:tools:pinned")).toContain("qr");
  } finally { vi.unstubAllGlobals(); }
});
