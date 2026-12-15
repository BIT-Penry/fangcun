import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getAiServiceConfig, type AiServiceConfig } from "../../shared/aiService";
import { openExternalUrl } from "../../shared/openExternal";
import type { BookmarksStore } from "../bookmarks/types";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { BookmarksProvider } from "../bookmarks/BookmarksContext";
import { readCache, readTopics, TOPICS_KEY, UNREAD_KEY } from "./paperStorage";
import { buildQuery, latestPapers, parsePapers } from "./papers";
import { MemoryRouter } from "react-router-dom";
import { Guide } from "../guide/Guide";
import { PaperTracker } from "./PaperTracker";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class { constructor(public onmessage: (value: unknown) => void) {} },
}));
vi.mock("../../shared/aiService", () => ({ getAiServiceConfig: vi.fn() }));
vi.mock("../../shared/openExternal", () => ({ openExternalUrl: vi.fn() }));

const topic = { name: "导航", keywords: "UAV, drone\nvisual navigation", categories: "cs.RO, cs.CV", exclude: "survey" };
const explanation = { title: "无人机导航", problem: "定位问题", method: "融合传感器", contribution: "降低误差", takeaway: "改善导航精度。" };
const title = "Navigation & Mapping";
const entry = (version: number, age = 0, id = "2512.00312") => `<entry>
  <id>http://arxiv.org/abs/${id}v${version}</id><title>Navigation &amp; Mapping</title>
  <updated>${new Date(Date.now() - age * 86400000).toISOString()}</updated>
  <author><name>Lin Li</name></author><arxiv:primary_category term="cs.RO"/>
  <summary>We study
    navigation.</summary></entry>`;
const feed = (...entries: string[]) => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:os="http://a9.com/-/spec/opensearch/1.1/"><os:totalResults>${entries.length}</os:totalResults>${entries.join("")}</feed>`;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const daily = (...titles: string[]) => '<feed xmlns:dc="http://purl.org/dc/elements/1.1/"><id>http://rss.arxiv.org/atom/cs.RO+cs.CV</id>'
  + titles.map((name, i) => '<entry><id>oai:arXiv.org:2612.0000' + i + 'v2</id><title>' + name + '</title>'
    + '<published>' + new Date().toISOString() + '</published><dc:creator>Ada Lee</dc:creator>'
    + '<category term="cs.CV"/><summary>arXiv:2612.00000v2 Announce Type: replace\nAbstract: Visual-navigation tasks.</summary></entry>').join("") + '</feed>';

const createBookmark = vi.fn();
const savedUrls = vi.fn();
const onSaved = vi.fn();
const onUnreadChange = vi.fn();

function renderTracker(withGuide = false) {
  const tracker = <PaperTracker shown repository={{ savedUrls }} onSaved={onSaved} onUnreadChange={onUnreadChange} />;
  return render(<BrowserPreferenceProvider initialPreference="firefox">
    <BookmarksProvider repository={{ createBookmark } as unknown as BookmarksStore}>
      {withGuide ? <MemoryRouter initialEntries={["/papers"]}><Guide>{tracker}</Guide></MemoryRouter> : tracker}
    </BookmarksProvider>
  </BrowserPreferenceProvider>);
}

describe("arXiv subscriptions", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", window.sessionStorage);
    vi.mocked(invoke).mockReset();
    localStorage.clear();
    savedUrls.mockReset().mockResolvedValue([]);
    createBookmark.mockReset().mockResolvedValue(undefined);
    onSaved.mockClear();
    onUnreadChange.mockClear();
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: false } as AiServiceConfig);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows the first-use tour on an empty subscription form without requesting papers", async () => {
    const user = userEvent.setup();
    const first = renderTracker(true);
    expect(screen.getByLabelText("英文关键词")).toBeVisible();
    expect(screen.getByText("订阅你的研究方向")).toBeVisible();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-side");
    expect(screen.getByRole("switch", { name: "下次仍显示" })).not.toBeChecked();
    await user.click(screen.getByText("下一步"));
    expect(screen.getByText("从摘要读懂论文")).toBeVisible();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-side");
    await user.click(screen.getByText("完成"));
    expect(invoke).not.toHaveBeenCalled();
    first.unmount();
    renderTracker(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("groups synonyms, combines lines and categories, and rejects malformed conditions", () => {
    expect(buildQuery(topic)).toBe('(cat:cs.RO OR cat:cs.CV) AND (ti:UAV OR abs:UAV OR ti:drone OR abs:drone) AND (ti:"visual navigation" OR abs:"visual navigation") ANDNOT (ti:survey OR abs:survey)');
    expect(buildQuery({ ...topic, keywords: "", exclude: "", categories: "math.AP" })).toBe("(cat:math.AP)");
    expect(() => buildQuery({ ...topic, categories: "", keywords: "" })).toThrow("关键词");
    expect(() => buildQuery({ ...topic, categories: "cs.RO OR cat:cs.AI" })).toThrow("学科");
    expect(() => buildQuery({ ...topic, keywords: '" AND all:' })).toThrow("引号");
  });

  it("keeps only the newest revision and distinguishes empty feeds from errors", () => {
    const papers = latestPapers(parsePapers(feed(entry(2), entry(1))));
    expect(papers).toHaveLength(1);
    expect(papers[0]).toMatchObject({ version: 2, id: "2512.00312", title, authors: "Lin Li", category: "cs.RO", summary: "We study navigation." });
    expect(parsePapers(feed())).toEqual([]);
    expect(() => parsePapers(feed(entry(1, 0, "../invalid")))).toThrow();
    expect(() => parsePapers("<html>Error</html>")).toThrow();
    expect(() => parsePapers("<feed><entry><title>Error</title></entry></feed>")).toThrow();
  });

  it("works without AI, keeps cached results offline and removes only the subscription", async () => {
    const user = userEvent.setup();
    localStorage.setItem("fangcun:home:options", "untouched");
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(2), entry(1), entry(1, 4, "2512.00313")));
    const { unmount } = renderTracker();
    expect(invoke).not.toHaveBeenCalled();
    await user.click(button("无人机导航"));
    await user.click(button("3 天"));
    await user.click(button("保存并检索"));
    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.getByText("修订 v2")).toBeVisible();
    expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
    await user.click(button(title));
    expect(screen.getByText("Lin Li")).toBeVisible();
    expect(button("AI 解读")).toBeDisabled();
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
    vi.mocked(openExternalUrl).mockResolvedValue(undefined);
    await user.click(button("PDF"));
    expect(openExternalUrl).toHaveBeenCalledWith("https://arxiv.org/pdf/2512.00312", "firefox");
    await user.click(button(/收藏 Navigation/));
    expect(createBookmark).toHaveBeenCalledWith(expect.objectContaining({
      url: "https://arxiv.org/abs/2512.00312", title, description: "We study navigation.", tags: ["arXiv"],
    }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onUnreadChange).toHaveBeenLastCalledWith(0);
    expect(button("已收藏")).toBeDisabled();
    unmount();
    renderTracker();
    expect(await screen.findByText(title)).toBeVisible();
    expect(invoke).toHaveBeenCalledTimes(1);
    vi.mocked(invoke).mockRejectedValueOnce("无法连接 arXiv");
    await user.click(button("刷新论文"));
    expect(await screen.findByText(/保留上次结果/)).toBeVisible();
    expect(screen.getByText(title)).toBeVisible();
    await user.click(button("编辑订阅"));
    await user.click(button("取消订阅"));
    await user.click(button("确认取消订阅"));
    expect(readTopics()).toEqual([]);
    expect(localStorage.getItem("fangcun:home:options")).toBe("untouched");
  });

  it("requires confirmation of AI drafts and sends only the chosen title and abstract for explanation", async () => {
    const user = userEvent.setup();
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, displayName: "模型 A" } as AiServiceConfig);
    vi.mocked(invoke).mockResolvedValueOnce(topic).mockResolvedValueOnce(feed(entry(1))).mockResolvedValueOnce(explanation);
    renderTracker();
    await user.click(button("AI 生成检索词"));
    await user.type(await screen.findByLabelText("研究方向"), "视觉导航");
    await user.click(button("生成草稿"));
    expect(invoke).toHaveBeenCalledWith("suggest_paper_topic", { request: "视觉导航" });
    expect(localStorage.getItem(TOPICS_KEY)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("英文关键词"), { target: { value: "navigation" } });
    await user.click(button("保存并检索"));
    await user.click(await screen.findByText(title));
    expect(invoke).toHaveBeenNthCalledWith(2, "fetch_arxiv_papers", { query: buildQuery({ ...topic, keywords: "navigation" }), categories: ["cs.RO", "cs.CV"] });
    await user.click(button("AI 解读"));
    expect(await screen.findByText(explanation.contribution)).toBeVisible();
    expect(invoke).toHaveBeenLastCalledWith("explain_paper", { title, summary: "We study navigation.", updates: expect.any(Channel) });
    await user.click(button("编辑订阅"));
    await user.type(screen.getByLabelText("订阅名称"), "研究");
    vi.mocked(invoke).mockRejectedValueOnce("网络不可用");
    await user.click(button("保存并检索"));
    expect(await screen.findByText(explanation.takeaway)).toBeVisible();
    expect(readTopics()[0].name).toBe("导航研究");
  });

  it("shows the takeaway early, keeps previews on their own paper and caches only the complete answer", async () => {
    const user = userEvent.setup();
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, displayName: "模型 A" } as AiServiceConfig);
    let finish!: (answer: typeof explanation) => void;
    const answer = new Promise<typeof explanation>((resolve) => { finish = resolve; });
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1), entry(1, 1, "2512.00313").replace("Navigation &amp; Mapping", "Other")))
      .mockReturnValueOnce(answer);
    const view = renderTracker();
    await user.click(await screen.findByText(title));
    await user.click(button("AI 解读"));
    const { updates } = vi.mocked(invoke).mock.calls[1][1] as { updates: Channel<typeof explanation> };
    act(() => updates.onmessage({ ...explanation, title: "", problem: "", method: "", contribution: "" }));
    expect(screen.getByText(explanation.takeaway)).toBeVisible();
    expect(screen.getByText("解读中…")).toBeVisible();
    expect(screen.queryByText("研究问题")).toBeNull();
    expect(readCache(readTopics()).explanations).toEqual({});
    await user.click(button("Other"));
    expect(button("AI 解读")).toBeDisabled();
    act(() => updates.onmessage({ ...explanation, method: "", contribution: "" }));
    expect(screen.queryByText(explanation.problem)).toBeNull();
    await user.click(screen.getByText(title));
    expect(screen.getByText(explanation.problem)).toBeVisible();
    await act(async () => finish(explanation));
    expect(screen.getByText(explanation.contribution)).toBeVisible();
    expect(screen.queryByText("解读中…")).toBeNull();
    expect(readCache(readTopics()).explanations["2512.00312v1"]).toEqual(explanation);
    view.unmount();
    renderTracker();
    await user.click(screen.getByText(title));
    expect(screen.getByText(explanation.contribution)).toBeVisible();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("clears interrupted previews, allows retry, and ignores late messages from the first request", async () => {
    const user = userEvent.setup();
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, displayName: "模型 A" } as AiServiceConfig);
    let interrupt!: (reason: string) => void;
    let finish!: (answer: typeof explanation) => void;
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1)))
      .mockReturnValueOnce(new Promise((_, reject) => { interrupt = reject; }))
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderTracker();
    await user.click(await screen.findByText(title));
    await user.click(button("AI 解读"));
    const { updates } = vi.mocked(invoke).mock.calls[1][1] as { updates: Channel<typeof explanation> };
    act(() => updates.onmessage({ ...explanation, contribution: "" }));
    await act(async () => interrupt("连接中断"));
    expect(screen.queryByText(explanation.takeaway)).toBeNull();
    expect(readCache(readTopics()).explanations).toEqual({});
    expect(screen.getByRole("alert")).toHaveTextContent("连接中断");
    expect(invoke).toHaveBeenCalledTimes(2);
    await user.click(button("重新解读"));
    expect(invoke).toHaveBeenLastCalledWith("explain_paper", { title, summary: "We study navigation.", updates: null });
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => updates.onmessage({ ...explanation, contribution: "" }));
    expect(screen.queryByText(explanation.takeaway)).toBeNull();
    await act(async () => finish(explanation));
    expect(screen.getByText(explanation.contribution)).toBeVisible();
  });

  it("merges subscriptions without duplicating papers and refreshes stale feeds once", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }, { ...topic, name: "避障", id: "two", days: 1 }]));
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1))).mockResolvedValueOnce(feed(entry(2)));
    renderTracker();
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("修订 v2")).toBeVisible();
    expect(screen.getAllByText(title)).toHaveLength(1);
    await userEvent.click(button("全部标为已读"));
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
  });

  it("recognizes existing bookmarks and never overwrites them", async () => {
    savedUrls.mockResolvedValue(["https://arxiv.org/abs/2512.00312"]);
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1)));
    renderTracker();
    expect(await screen.findByRole("button", { name: "已收藏" })).toBeDisabled();
    expect(createBookmark).not.toHaveBeenCalled();
  });

  it("shows a retry, not zero matches, for an unavailable search with no cache", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(invoke).mockRejectedValueOnce("arXiv 繁忙").mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed());
    renderTracker();
    expect(await screen.findByRole("alert")).toHaveTextContent("arXiv 繁忙");
    expect(screen.queryByText(/0 篇|暂无匹配/)).toBeNull();
    await userEvent.click(button("重试"));
    expect(await screen.findByText("近 7 天无相关论文")).toBeVisible();
  });

  it("ranks title matches before newer abstract-only suggestions and caches the ranking", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 14 }]));
    const recent = entry(1).replace("Navigation &amp; Mapping", "Aerial tasks").replace("We study", "UAV");
    const older = entry(1, 10, "2512.00888").replace("Navigation &amp; Mapping", "UAV Navigation");
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(recent, older));
    const view = renderTracker();
    await screen.findByText(/2 篇相关论文/);
    expect(screen.getAllByRole("article")[0]).toHaveTextContent("UAV Navigation");
    view.unmount();
    renderTracker();
    expect(screen.getByText(/2 篇相关论文/)).toBeVisible();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("keeps a read marker when switching between 30 and 14 days", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, keywords: "robot", id: "one", days: 30 }]));
    vi.mocked(invoke).mockResolvedValue(feed(entry(1, 20)));
    renderTracker();
    await userEvent.click(await screen.findByRole("button", { name: title }));
    for (const days of [14, 30]) {
      await userEvent.click(button("编辑订阅"));
      await userEvent.click(button(days + " 天"));
      await userEvent.click(button("保存并检索"));
      expect(readTopics()[0].days).toBe(days);
      if (days === 14) await screen.findByText("近 14 天无精确匹配");
    }
    expect(await screen.findByText(title)).toBeVisible();
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
  });

  it("automatically broadens an empty result without changing subscriptions or unread counts", async () => {
    const sub = { ...topic, id: "one", days: 7, keywords: "UAV, drone\nvisual navigation, dynamic obstacle avoidance" };
    localStorage.setItem(TOPICS_KEY, JSON.stringify([sub]));
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(entry(1), entry(1, 9, "2512.00888")));
    renderTracker();
    expect(await screen.findByText(/1 篇相关论文/)).toBeVisible();
    expect(invoke).toHaveBeenLastCalledWith("fetch_arxiv_papers", {
      query: buildQuery({ ...sub, keywords: "UAV, drone\nnavigation, avoidance" }), categories: ["cs.RO", "cs.CV"],
    });
    await userEvent.click(button(title));
    expect(readTopics()).toEqual([sub]);
    expect(readCache(readTopics()).feeds.one.papers).toEqual([]);
    expect(readCache(readTopics()).read).toEqual([]);
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
  });

  it("keeps an exact empty feed intact when a broader search fails or has no recent results", async () => {
    const sub = { ...topic, id: "one", days: 3 };
    localStorage.setItem(TOPICS_KEY, JSON.stringify([sub]));
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockRejectedValueOnce("arXiv 繁忙")
      .mockResolvedValueOnce(feed(entry(1, 5)));
    renderTracker();

    expect(await screen.findByRole("alert")).toHaveTextContent("arXiv 繁忙");
    await userEvent.click(button("查找相关论文"));
    expect(await screen.findByText("近 3 天无相关论文")).toBeVisible();
    expect(readCache(readTopics()).feeds.one.papers).toEqual([]);
    expect(readTopics()).toEqual([sub]);
    expect(button("调整检索条件")).toBeVisible();
  });

  it("separates related daily papers from subscriptions and retries the original query", async () => {
    const sub = { ...topic, id: "one", days: 7, keywords: "UAV, drone\nvisual navigation, dynamic obstacle avoidance" };
    localStorage.setItem(TOPICS_KEY, JSON.stringify([sub]));
    const xml = daily("UAV navigation", "Drone survey on navigation", "DroneLab navigation",
      "Robot navigation", "UAV flight", "Drone avoidance", "Old UAV navigation")
      .replace(/Visual-navigation tasks\./g, "Planning tasks.")
      .replace(/Old UAV navigation<\/title><published>[^<]+/, "Old UAV navigation</title><published>2000-01-01T00:00:00Z");
    vi.mocked(invoke).mockResolvedValueOnce(xml).mockResolvedValueOnce(feed(entry(1)));
    const view = renderTracker();
    expect(await screen.findByText(/2 篇相关论文/)).toBeVisible();
    expect(screen.getByText("Drone avoidance")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/survey|DroneLab|Robot navigation|flight|Old UAV/)).toBeNull();
    await userEvent.click(button("UAV navigation"));
    expect(screen.getByText("Planning tasks.")).toBeVisible();
    expect(screen.queryByLabelText("未读")).toBeNull();
    expect(readCache(readTopics()).feeds.one.papers).toEqual([]);
    expect(readCache(readTopics()).read).toEqual([]);
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
    view.unmount();
    renderTracker();
    expect(screen.getByText("UAV navigation")).toBeVisible();
    await userEvent.click(button("重试完整检索"));
    expect(await screen.findByText(title)).toBeVisible();
    expect(vi.mocked(invoke).mock.calls[1]).toEqual(vi.mocked(invoke).mock.calls[0]);
    expect(readTopics()).toEqual([sub]);
    expect(screen.queryByText(/相关论文|UAV navigation/)).toBeNull();
    expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
  });

  it("keeps an older subscription and its reading state if the suggestions cache is malformed", async () => {
    const subs = [{ ...topic, id: "one", days: 7 }, { ...topic, id: "two", name: "导航二", days: 7 }];
    localStorage.setItem(TOPICS_KEY, JSON.stringify(subs));
    const [paper] = parsePapers(feed(entry(1)));
    const key = paper.id + "v1";
    const date = "2025-01-01";
    localStorage.setItem("fangcun:papers:cache:v1", JSON.stringify({
      feeds: { one: { date, papers: [paper] }, two: { date, papers: [], partial: true, related: {} } },
      read: [key], explanations: { [key]: explanation },
    }));
    const stored = readCache(readTopics());
    expect(stored.feeds.one?.papers).toEqual([paper]);
    expect(stored.feeds.two?.related).toBeUndefined();
    expect(stored.read).toEqual([key]);
    expect(stored.explanations[key]).toEqual(explanation);
  });

  it("distinguishes an empty issue from a completed empty search", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(invoke).mockResolvedValueOnce(daily("Robots")).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed());
    renderTracker();
    expect(await screen.findByText("最新一期暂无匹配")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(button("重试完整检索"));
    expect(await screen.findByText("近 7 天无相关论文")).toBeVisible();
    expect(screen.queryByText("重试完整检索")).toBeNull();
  });

  it("retries only incomplete subscriptions on a later visit, keeping the other unread count", async () => {
    const subs = [{ ...topic, id: "one", days: 7 }, { ...topic, name: "机器人", id: "two", days: 7, keywords: "robot" }];
    localStorage.setItem(TOPICS_KEY, JSON.stringify(subs));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 14, 12));
      vi.mocked(invoke).mockResolvedValueOnce(daily("UAV navigation").replace("Visual-navigation tasks.", "Flight."))
        .mockResolvedValueOnce(feed(entry(1))).mockResolvedValueOnce(feed());
      const first = renderTracker();
      expect(await screen.findByText(title)).toBeVisible();
      expect(screen.queryByText("UAV navigation")).toBeNull();
      expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
      first.unmount();
      vi.setSystemTime(Date.now() + 16 * 60_000);
      renderTracker();
      await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
      expect(vi.mocked(invoke).mock.calls[2]).toEqual(vi.mocked(invoke).mock.calls[0]);
      expect(screen.getByText(title)).toBeVisible();
      expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
    } finally { vi.useRealTimers(); }
  });

  it("filters the daily feed locally and keeps cached papers and read status during an outage", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1, 2)))
      .mockResolvedValueOnce(daily("A Drone", "UAV survey", "DroneLab", "Robots"))
      .mockResolvedValueOnce(daily("Robots")).mockResolvedValueOnce(feed(entry(2)));
    renderTracker();
    await userEvent.click(await screen.findByText(title));
    await userEvent.click(button("刷新论文"));
    expect(await screen.findByText(/最新一期/)).toBeVisible();
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.queryByText(/survey|DroneLab|Robots/)).toBeNull();
    expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
    await userEvent.click(button("A Drone"));
    expect(screen.getByText("Ada Lee")).toBeVisible();
    expect(screen.getByText("Visual-navigation tasks.")).toBeVisible();
    await userEvent.click(button("刷新论文"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("A Drone")).toBeVisible();
    await userEvent.click(button("重试完整检索"));
    expect(screen.queryByText(/最新一期|A Drone/)).toBeNull();
    expect(screen.getByText("修订 v2")).toBeVisible();
  });
});
