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
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  describe("subscription draft protection", () => {
    const editor = () => screen.getByLabelText("订阅名称").closest("form");
    const change = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
    const enableAi = () => vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, displayName: "模型 A" } as AiServiceConfig);
    async function editExisting() {
      localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
      vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1)));
      renderTracker();
      await screen.findByText(title);
      fireEvent.click(button("编辑订阅"));
    }

    it("tracks each field and returns to clean when the last change is undone", async () => {
      enableAi();
      renderTracker();
      fireEvent.click(button("AI 生成检索词"));
      await screen.findByLabelText("研究方向");
      expect(editor()).not.toHaveAttribute("data-unsaved");
      for (const field of ["订阅名称", "英文关键词", "排除词", "arXiv 学科代码", "研究方向"]) {
        change(field, "draft");
        expect(editor()).toHaveAttribute("data-unsaved", "true");
        change(field, "");
        expect(editor()).not.toHaveAttribute("data-unsaved");
      }
      fireEvent.click(button("30 天"));
      expect(editor()).toHaveAttribute("data-unsaved", "true");
      fireEvent.click(button("7 天"));
      expect(editor()).not.toHaveAttribute("data-unsaved");
      change("研究方向", "本地描述");
      fireEvent.click(button("AI 生成检索词"));
      expect(editor()).toHaveAttribute("data-unsaved", "true");
      fireEvent.click(button("AI 生成检索词"));
      expect(screen.getByLabelText("研究方向")).toHaveValue("本地描述");
      expect(localStorage.length).toBe(0);
      expect(invoke).not.toHaveBeenCalled();
    });

    it("waits before replacing a draft with an example and respects later edits", async () => {
      const user = userEvent.setup();
      let answer!: (yes: boolean) => void;
      const ask = vi.spyOn(window, "confirm")
        .mockResolvedValueOnce(false)
        .mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }) as unknown as boolean)
        .mockResolvedValueOnce(true);
      renderTracker();
      await user.click(button("14 天"));
      await user.click(button("世界模型"));
      await user.click(button("世界模型"));
      expect(ask).not.toHaveBeenCalled();
      change("订阅名称", "未保存");
      change("排除词", "survey");
      await user.click(button("具身智能"));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("未保存");
      expect(screen.getByLabelText("排除词")).toHaveValue("survey");
      await user.click(button("无人机导航"));
      change("订阅名称", "后来修改");
      await act(async () => answer(true));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("后来修改");
      await user.click(button("无人机导航"));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("无人机导航");
      expect(button("14 天")).toHaveAttribute("aria-pressed", "true");
      expect(ask).toHaveBeenCalledTimes(3);
      expect(localStorage.getItem(TOPICS_KEY)).toBeNull();
    });

    it("asks only when cancelling changed edits, and does not discard them on rejection", async () => {
      const user = userEvent.setup();
      const ask = vi.spyOn(window, "confirm").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      await editExisting();
      await user.click(button("取消编辑"));
      expect(ask).not.toHaveBeenCalled();
      await user.click(button("编辑订阅"));
      change("订阅名称", "新名称");
      await user.click(button("取消编辑"));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("新名称");
      expect(editor()).toHaveAttribute("data-unsaved", "true");
      await user.click(button("取消编辑"));
      expect(screen.queryByLabelText("订阅名称")).toBeNull();
      expect(readTopics()[0].name).toBe(topic.name);
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it("preserves changes when removal is declined and clears the old draft after removing the last subscription", async () => {
      const user = userEvent.setup();
      vi.spyOn(window, "confirm").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      await editExisting();
      change("英文关键词", "narrow search");
      await user.click(button("取消订阅"));
      await user.click(button("确认取消订阅"));
      expect(readTopics()).toHaveLength(1);
      expect(screen.getByLabelText("英文关键词")).toHaveValue("narrow search");
      await user.click(button("确认取消订阅"));
      expect(readTopics()).toEqual([]);
      expect(screen.getByLabelText("订阅名称")).toHaveValue("");
      expect(screen.getByLabelText("英文关键词")).toHaveValue("");
      expect(editor()).not.toHaveAttribute("data-unsaved");
    });

    it("keeps the draft through validation and storage failures, clearing the marker only on save", async () => {
      const user = userEvent.setup();
      await editExisting();
      change("订阅名称", "新名称");
      change("arXiv 学科代码", "bad/field");
      await user.click(button("保存并检索"));
      expect(screen.getByRole("alert")).toHaveTextContent("学科代码");
      expect(editor()).toHaveAttribute("data-unsaved", "true");
      change("arXiv 学科代码", "cs.CV");
      const storage = window.sessionStorage;
      const write = vi.fn(storage.setItem.bind(storage)).mockImplementationOnce(() => { throw new Error("full"); });
      vi.stubGlobal("localStorage", { getItem: storage.getItem.bind(storage), setItem: write });
      await user.click(button("保存并检索"));
      expect(write).toHaveBeenCalledWith(TOPICS_KEY, expect.any(String));
      expect(screen.getByText(/未能保存本地订阅/)).toBeVisible();
      expect(screen.getByLabelText("订阅名称")).toHaveValue("新名称");
      expect(editor()).toHaveAttribute("data-unsaved", "true");
      expect(readTopics()[0].name).toBe(topic.name);
      expect(invoke).toHaveBeenCalledTimes(1);
      vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1)));
      await user.click(button("保存并检索"));
      await screen.findByText(title);
      expect(readTopics()[0].name).toBe("新名称");
      expect(document.querySelector('[data-unsaved="true"]')).toBeNull();
    });

    it("asks before generation would replace unsaved fields and does not transmit anything on cancellation", async () => {
      const user = userEvent.setup();
      enableAi();
      const ask = vi.spyOn(window, "confirm").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      vi.mocked(invoke).mockRejectedValueOnce("模型不可用");
      renderTracker();
      change("英文关键词", "manual");
      await user.click(button("AI 生成检索词"));
      change("研究方向", "研究方向描述");
      await user.click(button("生成草稿"));
      expect(invoke).not.toHaveBeenCalled();
      expect(screen.getByLabelText("英文关键词")).toHaveValue("manual");
      await user.click(button("生成草稿"));
      expect(await screen.findByRole("alert")).toHaveTextContent("模型不可用");
      expect(ask).toHaveBeenCalledTimes(2);
      expect(invoke).toHaveBeenCalledExactlyOnceWith("suggest_paper_topic", { request: "研究方向描述" });
      expect(screen.getByLabelText("英文关键词")).toHaveValue("manual");
      expect(screen.getByLabelText("研究方向")).toHaveValue("研究方向描述");
      expect(editor()).toHaveAttribute("data-unsaved", "true");
    });

    it("ignores an old AI response after manual changes, even after a second generation starts", async () => {
      const user = userEvent.setup();
      enableAi();
      const ask = vi.spyOn(window, "confirm").mockResolvedValue(true);
      let first!: (result: typeof topic) => void;
      let second!: (result: typeof topic) => void;
      vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => { first = resolve; }))
        .mockReturnValueOnce(new Promise((resolve) => { second = resolve; }));
      renderTracker();
      await user.click(button("AI 生成检索词"));
      change("研究方向", "first");
      await user.click(button("生成草稿"));
      expect(ask).not.toHaveBeenCalled();
      expect(screen.getByLabelText("订阅名称")).toBeEnabled();
      change("订阅名称", "manual");
      change("研究方向", "second");
      await user.click(button("生成草稿"));
      await act(async () => first(topic));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("manual");
      expect(button("生成中…")).toBeDisabled();
      await act(async () => second({ ...topic, name: "新结果" }));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("新结果");
      expect(editor()).toHaveAttribute("data-unsaved", "true");
      expect(localStorage.length).toBe(0);
    });

    it("preserves an unused research description when declining manual save and never persists it", async () => {
      const user = userEvent.setup();
      enableAi();
      vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1)));
      const ask = vi.spyOn(window, "confirm").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      renderTracker();
      await user.click(button("无人机导航"));
      await user.click(button("AI 生成检索词"));
      change("研究方向", "不写入文件的描述");
      await user.click(button("保存并检索"));
      expect(invoke).not.toHaveBeenCalled();
      expect(screen.getByLabelText("研究方向")).toHaveValue("不写入文件的描述");
      expect(localStorage.getItem(TOPICS_KEY)).toBeNull();
      await user.click(button("保存并检索"));
      await screen.findByText(title);
      expect(ask).toHaveBeenCalledTimes(2);
      expect(invoke).toHaveBeenCalledExactlyOnceWith("fetch_arxiv_papers", expect.any(Object));
      expect(JSON.stringify(localStorage)).not.toContain("不写入文件的描述");
      expect(readTopics()[0].name).toBe("无人机导航");
    });

    it("does not apply late results after hiding AI or replace manual content with invalid generated criteria", async () => {
      const user = userEvent.setup();
      enableAi();
      let finish!: (result: typeof topic) => void;
      vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
        .mockResolvedValueOnce({ ...topic, categories: "invalid/field" });
      vi.spyOn(window, "confirm").mockResolvedValue(true);
      renderTracker();
      await user.click(button("AI 生成检索词"));
      change("研究方向", "first");
      await user.click(button("生成草稿"));
      await user.click(button("AI 生成检索词"));
      expect(button("保存并检索")).toBeEnabled();
      await act(async () => finish(topic));
      expect(screen.getByLabelText("订阅名称")).toHaveValue("");
      change("订阅名称", "manual");
      await user.click(button("AI 生成检索词"));
      await user.click(button("生成草稿"));
      expect(await screen.findByRole("alert")).toHaveTextContent(/生成失败/);
      expect(screen.getByLabelText("订阅名称")).toHaveValue("manual");
      expect(screen.getByLabelText("研究方向")).toHaveValue("first");
    });
  });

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

  it.each([
    ["HTML 错误页", "<html><body>temporarily unavailable</body></html>"],
    ["空响应", ""],
    ["空 feed 缺少结果数", "<feed/>"],
    ["XML 被截断", feed(entry(2)).slice(0, -9)],
    ["有结果数却缺少记录", feed().replace(">0<", ">2<")],
    ["结果数为零却有记录", feed(entry(2)).replace(">1<", ">0<")],
    ["错误页中的零值", "<feed><error><totalResults>0</totalResults></error></feed>"],
    ["完整检索缺少摘要", feed(entry(2).replace(/<summary>[\s\S]*?<\/summary>/, ""))],
    ["arXiv 错误条目", feed(entry(2).replace("/abs/2512.00312v2", "/api/errors#invalid_query"))],
  ])("HTTP 200 但%s时保留本地论文与已读状态，允许重试", async (_, xml) => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7, keywords: "navigation" }]));
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1))).mockResolvedValueOnce(xml).mockResolvedValueOnce(feed(entry(2)));
    renderTracker();
    await userEvent.click(await screen.findByText(title));
    const saved = readCache(readTopics());
    expect(saved.read).toEqual(["2512.00312v1"]);
    await userEvent.click(button("刷新论文"));
    expect(screen.getByRole("alert")).toHaveTextContent(/arXiv.*保留上次结果/);
    expect(screen.getByText(title)).toBeVisible();
    expect(readCache(readTopics())).toEqual(saved);
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
    await userEvent.click(button("重试"));
    expect(await screen.findByText("修订 v2")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
  });

  it("空日刊只合并缓存，明确的零条完整检索才更新为无匹配", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7, keywords: "navigation" }]));
    vi.mocked(invoke).mockResolvedValueOnce(feed(entry(1))).mockResolvedValueOnce(daily()).mockResolvedValueOnce(feed());
    renderTracker();
    await userEvent.click(await screen.findByText(title));
    await userEvent.click(button("刷新论文"));
    expect(screen.getByText(/部分结果/)).toBeVisible();
    expect(screen.getByText(title)).toBeVisible();
    expect(readCache(readTopics()).feeds.one.papers).toHaveLength(1);
    await userEvent.click(button("重试完整检索"));
    expect(await screen.findByText("近 7 天无精确匹配")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(title)).toBeNull();
    expect(readCache(readTopics()).feeds.one.papers).toEqual([]);
    expect(readCache(readTopics()).read).toEqual(["2512.00312v1"]);
  });

  it("空日刊保留同一订阅的近期相关论文和解读，完整检索恢复后只展示精确命中", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 19, 15));
      localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
      vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, displayName: "模型 A" } as AiServiceConfig);
      const suggestion = entry(1, 1, "2512.00888").replace("Navigation &amp; Mapping", "UAV navigation");
      vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(suggestion))
        .mockResolvedValueOnce(explanation).mockResolvedValueOnce(daily()).mockResolvedValueOnce(feed(entry(1)));
      const view = renderTracker();
      await userEvent.click(await screen.findByText("UAV navigation"));
      await userEvent.click(button("AI 解读"));
      expect(await screen.findByText(explanation.takeaway)).toBeVisible();
      view.unmount();

      vi.setSystemTime(Date.now() + 86_400_000);
      renderTracker();
      expect(await screen.findByText("重试完整检索")).toBeVisible();
      const cache = readCache(readTopics());
      expect(cache.feeds.one.papers).toEqual([]);
      expect(cache.feeds.one.related).toEqual(parsePapers(feed(suggestion)));
      expect(cache.explanations["2512.00888v1"]).toEqual(explanation);
      expect(screen.getByText(explanation.takeaway)).toBeVisible();
      expect(cache.read).toEqual([]);
      expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
      expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual([
        "fetch_arxiv_papers", "fetch_arxiv_papers", "explain_paper", "fetch_arxiv_papers",
      ]);

      await userEvent.click(button("重试完整检索"));
      expect(await screen.findByText(title)).toBeVisible();
      expect(screen.queryByText("UAV navigation")).toBeNull();
      expect(readCache(readTopics()).feeds.one.related).toBeUndefined();
      expect(localStorage.getItem(UNREAD_KEY)).toBe("1");
    } finally { vi.useRealTimers(); }
  });

  it("日刊相关论文排在缓存前，按编号保留最高版本并限制为五篇", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    const previous = [1, 3, 1, 1, 1].map((version, i) => entry(version, 1 + i, "2612.0000" + i)
      .replace("Navigation &amp; Mapping", "UAV navigation " + i));
    const published = new Date().toISOString();
    const latest = daily("New UAV navigation", "Other UAV navigation", "New drone navigation")
      .replace(/Visual-navigation tasks\./g, "Planning tasks.").replace("2612.00002", "2612.00009")
      .replace(/<published>[^<]+/g, "<published>" + published);
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(...previous)).mockResolvedValueOnce(latest);
    renderTracker();
    await screen.findByText(/5 篇相关论文/);
    await userEvent.click(button("刷新论文"));
    expect(await screen.findByText("重试完整检索")).toBeVisible();
    expect(readCache(readTopics()).feeds.one.related?.map(p => p.id + "v" + p.version)).toEqual([
      "2612.00000v2", "2612.00001v3", "2612.00009v2", "2612.00002v1", "2612.00003v1",
    ]);
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
  });

  it("缩短时间窗剔除过期相关论文，改变关键词后不再复用旧推荐", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    const recent = entry(1).replace("Navigation &amp; Mapping", "UAV navigation");
    const older = entry(1, 4, "2512.00888").replace("Navigation &amp; Mapping", "Drone navigation");
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(recent, older))
      .mockResolvedValueOnce(daily()).mockResolvedValueOnce(daily());
    renderTracker();
    await screen.findByText(/2 篇相关论文/);
    await userEvent.click(button("编辑订阅"));
    await userEvent.click(button("3 天"));
    await userEvent.click(button("保存并检索"));
    expect(await screen.findByText("重试完整检索")).toBeVisible();
    expect(readCache(readTopics()).feeds.one.related).toEqual(parsePapers(feed(recent)));
    await userEvent.click(button("编辑订阅"));
    fireEvent.change(screen.getByLabelText("英文关键词"), { target: { value: "robot" } });
    await userEvent.click(button("保存并检索"));
    expect(await screen.findByText("重试完整检索")).toBeVisible();
    expect(readCache(readTopics()).feeds.one.related).toEqual([]);
    expect(screen.queryByText("UAV navigation")).toBeNull();
  });

  it("完整检索先返回零条时保留解读，补查同一版本沿用，修订版不复用", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, displayName: "模型 A" } as AiServiceConfig);
    let finish!: (value: string) => void;
    const suggestion = entry(1).replace("Navigation &amp; Mapping", "UAV navigation");
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(suggestion)).mockResolvedValueOnce(explanation)
      .mockResolvedValueOnce(feed()).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(suggestion.replace("00312v1", "00312v2")));
    renderTracker();
    await userEvent.click(await screen.findByText("UAV navigation"));
    await userEvent.click(button("AI 解读"));
    expect(await screen.findByText(explanation.takeaway)).toBeVisible();
    await userEvent.click(button("刷新论文"));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(5));
    expect(screen.getByText(explanation.takeaway)).toBeVisible();
    expect(readCache(readTopics()).explanations["2512.00312v1"]).toEqual(explanation);
    await act(async () => finish(feed(suggestion)));
    expect(screen.getByText(explanation.takeaway)).toBeVisible();
    expect(readCache(readTopics()).explanations["2512.00312v1"]).toEqual(explanation);
    await userEvent.click(button("刷新论文"));
    expect(await screen.findByText("修订 v2")).toBeVisible();
    expect(screen.queryByText(explanation.takeaway)).toBeNull();
    expect(readCache(readTopics()).explanations).toEqual({});
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "explain_paper")).toHaveLength(1);
    expect(localStorage.getItem(UNREAD_KEY)).toBe("0");
  });

  it("补查失败可重试，部分返回保留相关缓存，完整补查无结果才清空", async () => {
    localStorage.setItem(TOPICS_KEY, JSON.stringify([{ ...topic, id: "one", days: 7 }]));
    const fresh = daily("Drone navigation").replace("Visual-navigation tasks.", "Planning tasks.");
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(entry(1)))
      .mockResolvedValueOnce(feed()).mockRejectedValueOnce("arXiv 繁忙")
      .mockResolvedValueOnce(feed()).mockResolvedValueOnce(fresh)
      .mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed());
    renderTracker();
    await screen.findByText(title);
    await userEvent.click(button("刷新论文"));
    expect(await screen.findByRole("alert")).toHaveTextContent("arXiv 繁忙");
    expect(screen.getByText(title)).toBeVisible();
    expect(invoke).toHaveBeenCalledTimes(4);
    await userEvent.click(button("刷新论文"));
    expect(await screen.findByText("Drone navigation")).toBeVisible();
    expect(screen.getByText(title)).toBeVisible();
    expect(invoke).toHaveBeenCalledTimes(6);
    await userEvent.click(button("刷新论文"));
    expect(await screen.findByText("近 7 天无相关论文")).toBeVisible();
    expect(readCache(readTopics()).feeds.one.related).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(8);
  });

  it("全部视图刷新后仅在打开相应订阅时补查，途中切换订阅不重复请求或串入结果", async () => {
    const subs = [{ ...topic, id: "one", days: 7 }, { ...topic, id: "two", name: "机器人", days: 7, keywords: "robot" }];
    localStorage.setItem(TOPICS_KEY, JSON.stringify(subs));
    const suggestion = entry(1).replace("Navigation &amp; Mapping", "UAV navigation");
    let finish!: (value: string) => void;
    vi.mocked(invoke).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed(suggestion))
      .mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed())
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    renderTracker();
    await screen.findByText("这段时间暂无匹配论文");
    await userEvent.click(button("导航"));
    await screen.findByText("UAV navigation");
    await userEvent.click(button("全部"));
    await userEvent.click(button("刷新论文"));
    await waitFor(() => expect(button("刷新论文")).toBeEnabled());
    expect(invoke).toHaveBeenCalledTimes(5);
    expect(screen.queryByText("UAV navigation")).toBeNull();
    await userEvent.click(button("导航"));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(6));
    expect(screen.getByText("UAV navigation")).toBeVisible();
    await userEvent.click(button("机器人"));
    await act(async () => finish(feed(suggestion)));
    expect(screen.queryByText("UAV navigation")).toBeNull();
    expect(readCache(readTopics()).feeds.two.related).toBeUndefined();
    await userEvent.click(button("导航"));
    expect(screen.getByText("UAV navigation")).toBeVisible();
    expect(invoke).toHaveBeenCalledTimes(6);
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
