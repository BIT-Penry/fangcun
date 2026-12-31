import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strToU8, zipSync } from "fflate";
import { StrictMode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { generateSkillTags, getAiServiceConfig } from "../../shared/aiService";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SKILL_CARD_BATCH_SIZE, SKILL_COLLECTION_BATCH_SIZE, SkillsPage } from "./SkillsPage";
import { SkillDetailPage } from "./SkillDetailPage";
import { fetchGithubSkill } from "./github";
import { SkillsProvider } from "./SkillsContext";
import type { Skill, SkillsStore } from "./types";
vi.mock("../../shared/aiService", () => ({ getAiServiceConfig: vi.fn().mockResolvedValue({ configured: false }), generateSkillTags: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn().mockResolvedValue(null) }));
vi.mock("./github", () => ({
  fetchGithubSkill: vi.fn().mockResolvedValue({ filename: "read.md", data: new TextEncoder().encode("# 读取文档") }),
}));
function item(id: string, sourceName: string): Skill {
  return { id, name: id, sourceName, description: "说明", content: "# 使用", notes: "", packageType: "markdown", packageData: null, coverDataUrl: null, isFavorite: false, tags: ["研究"], compatibility: ["Codex"], resources: [], createdAt: "old", updatedAt: "now" };
}
function setup(records: Skill[], route = "/skills", listSkills = vi.fn().mockResolvedValue(records)) {
  const repository: SkillsStore = { listSkills, getSkill: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(), updateSkillsFromSource: vi.fn(), deleteSkill: vi.fn(), searchSkills: vi.fn() };
  render(<StrictMode><MemoryRouter initialEntries={[route]}><SkillsProvider repository={repository}><SkillsPage /></SkillsProvider></MemoryRouter></StrictMode>);
  return repository;
}

const service = { configured: true, displayName: "测试服务", provider: "custom" as const, baseUrl: "https://example.invalid:8443/v1", model: "sample" };
const recipient = { name: service.displayName, endpoint: service.baseUrl };
const source = { filename: "read.md", data: strToU8("# 读取文档"), preferredSkillPath: null };

function pending<T>() {
  let finish!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { finish = resolve; });
  return { promise, finish };
}

function startGithubImport(url = "https://github.com/acme/reader") {
  fireEvent.click(screen.getByRole("button", { name: "链接导入" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /使用 AI 推荐标签/ }));
  fireEvent.change(screen.getByLabelText("GitHub Skill 链接"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "读取并导入" }));
}

afterEach(() => vi.restoreAllMocks());

describe("GitHub skill consent and cancellation", () => {
  beforeEach(() => {
    vi.mocked(fetchGithubSkill).mockReset().mockResolvedValue(source);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(getAiServiceConfig).mockResolvedValue(service);
    vi.mocked(generateSkillTags).mockResolvedValue({ skills: [{ id: "0", tags: ["阅读"] }] });
  });

  it.each(["关闭链接导入", "链接导入", "切换页面"])("stops after %s while GitHub is pending", async (action) => {
    const fetch = pending<typeof source>();
    vi.mocked(fetchGithubSkill).mockReturnValueOnce(fetch.promise);
    const store: SkillsStore = { listSkills: vi.fn().mockResolvedValue([]), getSkill: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(),
      deleteSkill: vi.fn(), searchSkills: vi.fn(), updateSkillsFromSource: vi.fn() };
    render(<MemoryRouter initialEntries={["/skills"]}><SkillsProvider repository={store}>
      <Link to="/bookmarks">切换页面</Link>
      <Routes><Route path="/skills" element={<SkillsPage />} /><Route path="/bookmarks" element={<h1>书签</h1>} /></Routes>
    </SkillsProvider></MemoryRouter>);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    fireEvent.click(screen.getByRole(action === "切换页面" ? "link" : "button", { name: action }));
    await act(async () => fetch.finish(source));
    expect(getAiServiceConfig).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(generateSkillTags).not.toHaveBeenCalled();
    expect(store.createSkill).not.toHaveBeenCalled();
    expect(screen.queryByText(/正在从 GitHub/)).not.toBeInTheDocument();
  });

  it("does not ask for consent after closing during service lookup", async () => {
    const lookup = pending<typeof service>();
    vi.mocked(getAiServiceConfig).mockReturnValueOnce(lookup.promise);
    const store = setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    await waitFor(() => expect(getAiServiceConfig).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "关闭链接导入" }));
    await act(async () => lookup.finish(service));
    expect(window.confirm).not.toHaveBeenCalled();
    expect(generateSkillTags).not.toHaveBeenCalled();
    expect(store.createSkill).not.toHaveBeenCalled();
  });

  it("cancels before sending, allowing an explicit local-only retry", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const store = setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1));
    const message = vi.mocked(window.confirm).mock.calls[0][0];
    expect(message).toContain("测试服务（example.invalid:8443）");
    expect(message).toMatch(/名称.*简介.*正文.*技能库.*标签/);
    expect(message).toMatch(/收费/);
    expect(generateSkillTags).not.toHaveBeenCalled();
    expect(store.createSkill).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /使用 AI 推荐标签/ })).not.toBeChecked();
    expect(screen.getByLabelText("GitHub Skill 链接")).toHaveValue("https://github.com/acme/reader");
    fireEvent.click(screen.getByRole("button", { name: "读取并导入" }));
    await waitFor(() => expect(store.createSkill).toHaveBeenCalledTimes(1));
    expect(generateSkillTags).not.toHaveBeenCalled();
  });

  it("returns keyboard focus to the URL after declining the AI request", async () => {
    const user = userEvent.setup();
    vi.mocked(window.confirm).mockReturnValue(false);
    setup([]);
    await screen.findByText("技能库还是空的");
    await user.click(screen.getByRole("button", { name: "链接导入" }));
    const url = screen.getByLabelText("GitHub Skill 链接");
    await user.type(url, "https://github.com/acme/reader");
    await user.click(screen.getByRole("checkbox", { name: /使用 AI 推荐标签/ }));
    await user.click(screen.getByRole("button", { name: "读取并导入" }));
    expect(await screen.findByRole("status")).toHaveTextContent("已取消");
    expect(url).toHaveFocus();
    expect(url).toHaveAccessibleDescription(/已取消/);
    await user.click(screen.getByRole("button", { name: "关闭链接导入" }));
    expect(screen.getByRole("button", { name: "链接导入" })).toHaveFocus();
  });

  it("announces failed imports even when the user has moved to search", async () => {
    const network = pending<void>();
    vi.mocked(fetchGithubSkill).mockReturnValueOnce(network.promise.then(() => { throw "无法连接 GitHub"; }));
    setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    const search = screen.getByRole("searchbox", { name: "搜索技能库" });
    search.focus();
    fireEvent.change(search, { target: { value: "其他内容" } });
    await act(async () => network.finish());
    const url = screen.getByLabelText("GitHub Skill 链接");
    expect(screen.getByRole("alert")).toHaveTextContent(/导入失败.*无法连接 GitHub/);
    expect(url).toHaveAccessibleDescription(/导入失败.*无法连接 GitHub/);
    expect(search).toHaveFocus();
    expect(search).toHaveValue("其他内容");
    fireEvent.change(url, { target: { value: "https://github.com/acme/other" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(url).not.toHaveAttribute("aria-describedby");
  });

  it("leaves focus in search when AI declines the previous destination", async () => {
    const response = pending<void>();
    vi.mocked(generateSkillTags).mockReturnValueOnce(response.promise.then(() => { throw "AI 服务已变更，请重新确认"; }));
    setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    await waitFor(() => expect(generateSkillTags).toHaveBeenCalledTimes(1));
    const search = screen.getByRole("searchbox", { name: "搜索技能库" });
    search.focus();
    await act(async () => response.finish());
    expect(search).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(/导入失败.*AI 服务已变更/);
  });

  it("keeps focus on the opener when a closed request completes", async () => {
    const user = userEvent.setup();
    const load = pending<typeof source>();
    vi.mocked(fetchGithubSkill).mockReturnValueOnce(load.promise);
    setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    const toggle = screen.getByRole("button", { name: "链接导入" });
    await user.click(screen.getByRole("button", { name: "关闭链接导入" }));
    expect(toggle).toHaveFocus();
    await act(async () => load.finish(source));
    expect(toggle).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores an old AI response after closing and starting another import", async () => {
    const tags = pending<{ skills: { id: string; tags: string[] }[] }>();
    const next = pending<typeof source>();
    vi.mocked(generateSkillTags).mockReturnValueOnce(tags.promise);
    const store = setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    await waitFor(() => expect(generateSkillTags).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "关闭链接导入" }));
    vi.mocked(fetchGithubSkill).mockReturnValueOnce(next.promise);
    startGithubImport("https://github.com/acme/writer");
    await act(async () => tags.finish({ skills: [{ id: "0", tags: ["过期"] }] }));
    expect(store.createSkill).not.toHaveBeenCalled();
    expect(screen.getByLabelText("GitHub Skill 链接")).toHaveValue("https://github.com/acme/writer");
    expect(screen.getByText(/正在从 GitHub/)).toBeInTheDocument();
    await act(async () => next.finish(source));
    expect(store.createSkill).toHaveBeenCalledTimes(1);
    expect(store.createSkill).toHaveBeenCalledWith(expect.objectContaining({ sourceName: "https://github.com/acme/writer", tags: ["阅读"] }));
  });

  it("binds an entire collection to one approval, including saved library tags", async () => {
    vi.mocked(fetchGithubSkill).mockResolvedValueOnce({ ...source, filename: "skills.zip", data: zipSync({
      "reader/SKILL.md": strToU8("# Reader"), "writer/SKILL.md": strToU8("# Writer"),
    }) });
    const store = setup([item("existing", "local.md")]);
    await screen.findByRole("button", { name: "打开 existing 详情" });
    startGithubImport();
    await waitFor(() => expect(store.createSkill).toHaveBeenCalledTimes(2));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("2 个技能"));
    expect(generateSkillTags).toHaveBeenCalledWith([expect.objectContaining({ id: "0" }), expect.objectContaining({ id: "1" })], ["研究"], recipient);
  });

  it("keeps the URL and explains when the confirmed recipient is rejected", async () => {
    vi.mocked(generateSkillTags).mockRejectedValueOnce("AI 服务已变更，请重新确认");
    const store = setup([]);
    await screen.findByText("技能库还是空的");
    startGithubImport();
    expect(await screen.findByRole("alert")).toHaveTextContent("AI 服务已变更");
    expect(screen.getByLabelText("GitHub Skill 链接")).toHaveAccessibleDescription(/导入失败.*AI 服务已变更/);
    expect(screen.getByLabelText("GitHub Skill 链接")).toHaveFocus();
    expect(store.createSkill).not.toHaveBeenCalled();
    expect(screen.getByLabelText("GitHub Skill 链接")).toHaveValue("https://github.com/acme/reader");
  });
});

describe("skill library update entries", () => {
  it.each([true, false])("only opens a completed import when still on the original page (left: %s)", async (left) => {
    const imported = item("reader", "SKILL.md");
    const store: SkillsStore = {
      listSkills: vi.fn().mockResolvedValue([]), getSkill: vi.fn().mockResolvedValue(imported),
      createSkill: vi.fn().mockResolvedValue(imported.id), updateSkill: vi.fn(),
      deleteSkill: vi.fn(), searchSkills: vi.fn(), updateSkillsFromSource: vi.fn(),
    };
    // Once the store has accepted a write, navigation cannot cancel that write.
    const write = pending<string>();
    vi.mocked(store.createSkill).mockReturnValueOnce(write.promise);
    const notify = vi.fn();
    window.addEventListener("fangcun:skill-import", notify);
    try {
      render(<MemoryRouter initialEntries={["/skills"]}><SkillsProvider repository={store}>
        <Link to="/bookmarks">书签</Link>
        <Routes>
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/skills/:skillId" element={<SkillDetailPage />} />
          <Route path="/bookmarks" element={<input aria-label="标题" />} />
        </Routes>
      </SkillsProvider></MemoryRouter>);
      await screen.findByText("技能库还是空的");
      fireEvent.click(screen.getByRole("button", { name: "链接导入" }));
      fireEvent.change(screen.getByLabelText("GitHub Skill 链接"), { target: { value: "https://github.com/acme/reader" } });
      fireEvent.click(screen.getByRole("button", { name: "读取并导入" }));
      await waitFor(() => expect(store.createSkill).toHaveBeenCalledTimes(1));
      expect(screen.getByText(/正在保存.*技能/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "关闭链接导入" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "链接导入" })).toBeDisabled();
      if (left) {
        fireEvent.click(screen.getByRole("link", { name: "书签" }));
        const input = screen.getByLabelText("标题");
        input.focus();
        fireEvent.change(input, { target: { value: "未保存的书签" } });
      }
      await act(async () => write.finish(imported.id));
      expect(store.createSkill).toHaveBeenCalledTimes(1);
      if (left) {
        expect(screen.getByLabelText("标题")).toHaveValue("未保存的书签");
        expect(screen.getByLabelText("标题")).toHaveFocus();
        expect(notify.mock.calls[0][0].detail).toMatchObject({ message: "已导入 1 个技能", path: "/skills/reader" });
      } else {
        expect(await screen.findByRole("heading", { name: "reader" })).toBeInTheDocument();
        expect(notify).not.toHaveBeenCalled();
      }
    } finally { window.removeEventListener("fangcun:skill-import", notify); }
  });

  it.each([true, false])("restores focus after returning to a freshly loaded library (deleted: %s)", async (deleted) => {
    const records = ["one", "two", "three"].map((id) => item(id, "local.md"));
    const store: SkillsStore = {
      listSkills: vi.fn().mockResolvedValueOnce(records).mockResolvedValue(deleted ? [records[0], records[2]] : records),
      getSkill: vi.fn().mockResolvedValue(records[1]), createSkill: vi.fn(), updateSkill: vi.fn(),
      deleteSkill: vi.fn(), searchSkills: vi.fn(), updateSkillsFromSource: vi.fn(),
    };
    render(<MemoryRouter initialEntries={["/skills"]}><SkillsProvider repository={store}>
      <main className="app-content"><Routes>
        <Route path="/skills" element={<SkillsPage />} />
        <Route path="/skills/:skillId" element={<SkillDetailPage />} />
      </Routes></main>
    </SkillsProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "打开 two 详情" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      fireEvent.click(await screen.findByRole("button", { name: deleted ? "删除 Skill" : "返回技能库" }));
      expect(await screen.findByRole("button", { name: deleted ? "打开 three 详情" : "打开 two 详情" })).toHaveFocus();
    } finally { confirm.mockRestore(); }
  });

  it("does not request tags or write to the repository on open", async () => {
    const store = setup([
      { ...item("reader", "https://github.com/acme/reader"), tags: [] },
      { ...item("writer", "https://github.com/acme/writer"), tags: ["A", "B", "C"] },
    ]);
    await screen.findByRole("button", { name: "打开 reader 详情" });
    expect(getAiServiceConfig).not.toHaveBeenCalled();
    expect(generateSkillTags).not.toHaveBeenCalled();
    expect(store.updateSkill).not.toHaveBeenCalled();
  });

  it("opens the file picker only once via the homepage shortcut", async () => {
    setup([], "/skills?import=1");
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("技能库还是空的")).toBeInTheDocument();
  });

  it.each([false, true])("only calls AI when selected on import (opt-in %s)", async (optIn) => {
    const store = setup([]);
    await screen.findByText("技能库还是空的");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(getAiServiceConfig).mockResolvedValue(service);
    vi.mocked(generateSkillTags).mockResolvedValue({ skills: [{ id: "0", tags: ["研究"] }] });
    fireEvent.click(screen.getByRole("button", { name: "链接导入" }));
    const option = screen.getByRole("checkbox", { name: /使用 AI 推荐标签/ });
    expect(option).not.toBeChecked();
    if (optIn) fireEvent.click(option);
    fireEvent.change(screen.getByLabelText("GitHub Skill 链接"), { target: { value: "https://github.com/acme/reader" } });
    fireEvent.click(screen.getByRole("button", { name: "读取并导入" }));
    await waitFor(() => expect(store.createSkill).toHaveBeenCalledWith(expect.objectContaining({
      tags: optIn ? ["研究"] : [],
    })));
    expect(generateSkillTags).toHaveBeenCalledTimes(optIn ? 1 : 0);
    expect(window.confirm).toHaveBeenCalledTimes(optIn ? 1 : 0);
    if (optIn) expect(generateSkillTags).toHaveBeenCalledWith([expect.objectContaining({ id: "0" })], [], recipient);
  });

  it("shows a retry action instead of the empty library on read failure", async () => {
    const list = vi.fn().mockRejectedValue(new Error("read"));
    setup([], "/skills", list);
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取");
    expect(screen.queryByText("技能库还是空的")).toBeNull();
    list.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("技能库还是空的")).toBeInTheDocument();
  });

  it("keeps the same members when entering a collection found by name", async () => {
    const source = "https://github.com/acme/research-tools";
    window.sessionStorage.setItem("fangcun:skills:collection", JSON.stringify(source));
    window.sessionStorage.setItem("fangcun:skills:favorites", "true");
    setup([item("reader", source), item("writer", source)], "/skills?q=research");
    fireEvent.click(await screen.findByRole("button", { name: "打开合集 Research Tools" }));
    expect(screen.getByRole("button", { name: "打开 reader 详情" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开 writer 详情" })).toBeInTheDocument();
  });

  it("shows source and update dates and keeps linking accessible via more actions", async () => {
    const updatedAt = new Date(2026, 10, 16, 12).toISOString();
    setup([{ ...item("local", "library.zip"), updatedAt }]);
    expect(await screen.findByText("library.zip")).toBeInTheDocument();
    expect(screen.getByText("2026-11-16 更新")).toHaveAttribute("datetime", updatedAt);
    expect(screen.queryByRole("button", { name: "关联来源 local" })).toBeNull();
    const more = screen.getByRole("button", { name: "更多操作 local" });
    fireEvent.click(more);
    fireEvent.keyDown(more, { key: "Escape" });
    expect(more).toHaveFocus();
    expect(screen.queryByRole("button", { name: "关联来源 local" })).toBeNull();
    fireEvent.click(more);
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole("button", { name: "关联来源 local" }));
    expect(screen.getByRole("region", { name: "从来源更新" })).toBeInTheDocument();
  });

  it("updates the full collection even when search only shows one member", async () => {
    const records = [item("reader", "https://github.com/acme/skills"), item("writer", "https://github.com/acme/skills"), item("local", "local.zip")];
    Element.prototype.scrollIntoView = vi.fn();
    const repository = setup(records);
    expect(await screen.findByRole("button", { name: "更多操作 local" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索技能库" }), { target: { value: "reader" } });
    fireEvent.click(screen.getByRole("button", { name: "更新合集 Skills" }));
    expect(screen.getByText("2 个已有 Skill · 先读取预览，确认后保存")).toBeInTheDocument();
    expect(repository.updateSkillsFromSource).not.toHaveBeenCalled();
  });

  it("exposes full selected platform and tag names via title and filters accurately", async () => {
    const user = userEvent.setup();
    const records = [
      { ...item("markdown-skill", "local.md"), compatibility: ["通用 Markdown"], tags: ["长标签名称测试"] },
      { ...item("codex-skill", "local.md"), compatibility: ["Codex"], tags: ["研究"] },
    ];
    setup(records);
    expect(await screen.findByRole("button", { name: "打开 markdown-skill 详情" })).toBeInTheDocument();
    const tagSelect = screen.getByRole("combobox", { name: "按 Skill 标签筛选" });
    const platformSelect = screen.getByRole("combobox", { name: "按兼容平台筛选" });
    expect(tagSelect).toHaveAttribute("title", "全部标签");
    expect(platformSelect).toHaveAttribute("title", "全部平台");

    await user.selectOptions(platformSelect, "通用 Markdown");
    expect(platformSelect).toHaveAttribute("title", "通用 Markdown");
    expect(screen.getByRole("button", { name: "打开 markdown-skill 详情" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开 codex-skill 详情" })).toBeNull();

    await user.selectOptions(tagSelect, "长标签名称测试");
    expect(tagSelect).toHaveAttribute("title", "长标签名称测试");
    expect(screen.getByRole("button", { name: "打开 markdown-skill 详情" })).toBeInTheDocument();
  });
});

describe("large skill library progressive batching", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  function makeSkills(count: number): Skill[] {
    const half = Math.ceil(count / 2);
    return Array.from({ length: count }, (_, index) => {
      const id = `skill-${String(index).padStart(3, "0")}`;
      return {
        ...item(id, "local.md"),
        name: index < half ? `Alpha ${id}` : `Beta ${id}`,
        description: `第 ${index} 个技能说明`,
        tags: index % 2 === 0 ? ["研究", "自动化"] : ["写作"],
        compatibility: index % 2 === 0 ? ["通用 Markdown"] : ["Codex"],
        isFavorite: index < half,
      };
    });
  }

  it("caps initial mounted skill cards, reports full totals, and loads remaining batches cleanly", async () => {
    setup(makeSkills(200));

    await waitFor(() => expect(document.querySelector(".bookmarks-header")).toHaveTextContent("200 条资料"));
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);

    const loadMore = document.querySelector<HTMLButtonElement>(".skill-load-more")!;
    expect(loadMore).not.toBeNull();
    expect(loadMore).toHaveRole("button");
    expect(loadMore).toHaveAttribute("type", "button");
    expect(loadMore).toHaveAccessibleName(`已显示 ${SKILL_CARD_BATCH_SIZE} / 200 个技能 · 加载更多`);
    fireEvent.click(loadMore);
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 2);
    expect(loadMore).toHaveAccessibleName(`已显示 ${SKILL_CARD_BATCH_SIZE * 2} / 200 个技能 · 加载更多`);

    fireEvent.click(loadMore);
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 3);
    expect(loadMore).toHaveAccessibleName(`已显示 ${SKILL_CARD_BATCH_SIZE * 3} / 200 个技能 · 加载更多`);

    fireEvent.click(loadMore);
    expect(document.querySelectorAll(".skill-card")).toHaveLength(200);
    expect(document.querySelector(".skill-load-more")).toBeNull();
  });

  it("resets visible skill batch count when search changes or clears", async () => {
    setup(makeSkills(150));

    const header = document.querySelector<HTMLElement>(".bookmarks-header")!;
    const toolbar = document.querySelector<HTMLElement>(".skill-library-toolbar")!;
    await waitFor(() => expect(header).toHaveTextContent("150 条资料"));
    const loadMoreButton = () => document.querySelector<HTMLButtonElement>(".skill-load-more")!;
    fireEvent.click(loadMoreButton());
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 2);

    const searchInput = within(toolbar).getByLabelText("搜索技能库");
    fireEvent.change(searchInput, { target: { value: "Alpha" } });
    expect(header).toHaveTextContent("75 条资料");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);
    expect(loadMoreButton()).toHaveTextContent(`已显示 ${SKILL_CARD_BATCH_SIZE} / 75 个技能 · 加载更多`);

    // Load all remaining Alpha matches, then clear search and confirm reset back to initial batch size.
    fireEvent.click(loadMoreButton());
    expect(document.querySelectorAll(".skill-card")).toHaveLength(75);
    expect(document.querySelector(".skill-load-more")).toBeNull();

    fireEvent.change(searchInput, { target: { value: "" } });
    expect(header).toHaveTextContent("150 条资料");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);
    expect(loadMoreButton()).toHaveTextContent(`已显示 ${SKILL_CARD_BATCH_SIZE} / 150 个技能 · 加载更多`);
  });

  it("resets visible skill batch count when platform, tag, favorite, or clear-filter changes", async () => {
    setup(makeSkills(150));

    const header = document.querySelector<HTMLElement>(".bookmarks-header")!;
    const toolbar = document.querySelector<HTMLElement>(".skill-library-toolbar")!;
    await waitFor(() => expect(header).toHaveTextContent("150 条资料"));
    const loadMoreButton = () => document.querySelector<HTMLButtonElement>(".skill-load-more")!;
    fireEvent.click(loadMoreButton());
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 2);

    const platformSelect = within(toolbar).getByLabelText("按兼容平台筛选");
    fireEvent.change(platformSelect, { target: { value: "通用 Markdown" } });
    expect(platformSelect).toHaveAttribute("title", "通用 Markdown");
    expect(header).toHaveTextContent("75 条资料");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);

    fireEvent.click(loadMoreButton());
    expect(document.querySelectorAll(".skill-card")).toHaveLength(75);

    const tagSelect = within(toolbar).getByLabelText("按 Skill 标签筛选");
    fireEvent.change(tagSelect, { target: { value: "自动化" } });
    expect(tagSelect).toHaveAttribute("title", "自动化");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);

    fireEvent.click(within(header).getByText("清除筛选"));
    expect(header).toHaveTextContent("150 条资料");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);

    fireEvent.click(loadMoreButton());
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 2);
    fireEvent.click(within(toolbar).getByText("收藏"));
    expect(header).toHaveTextContent("75 条资料");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);
    expect(loadMoreButton()).toHaveTextContent(`已显示 ${SKILL_CARD_BATCH_SIZE} / 75 个技能 · 加载更多`);
  });

  it("auto-loads batches via IntersectionObserver against .app-content and disconnects cleanly", async () => {
    const instances: Array<{
      callback: IntersectionObserverCallback;
      options: IntersectionObserverInit | undefined;
      observe: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];

    class MockIntersectionObserver {
      readonly observe = vi.fn();
      readonly unobserve = vi.fn();
      readonly disconnect = vi.fn();
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        instances.push({ callback, options, observe: this.observe, disconnect: this.disconnect });
      }
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

    const store: SkillsStore = {
      listSkills: vi.fn().mockResolvedValue(makeSkills(130)),
      getSkill: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(),
      deleteSkill: vi.fn(), searchSkills: vi.fn(), updateSkillsFromSource: vi.fn(),
    };
    const { unmount } = render(<MemoryRouter initialEntries={["/skills"]}><SkillsProvider repository={store}>
      <main className="app-content"><SkillsPage /></main>
    </SkillsProvider></MemoryRouter>);

    // The header can render before the effect attaches the load-more observer.
    await waitFor(() => {
      expect(document.querySelector(".bookmarks-header")).toHaveTextContent("130 条资料");
      expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);
      expect(instances).toHaveLength(1);
    });
    expect(instances[0].options?.root).toBe(document.querySelector(".app-content"));
    expect(instances[0].observe).toHaveBeenCalledWith(document.querySelector(".skill-load-more"));

    // Non-intersecting callback does not expand batches.
    act(() => {
      instances[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);

    // Intersecting callback advances to batch 2 and reconnects observer cleanly.
    act(() => {
      instances[0].callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 2);
    expect(instances[0].disconnect).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(2);

    // Unmounting disconnects the active observer.
    unmount();
    expect(instances[1].disconnect).toHaveBeenCalledTimes(1);
  });

  it("batches both large collection lists and large collection detail grids", async () => {
    const records: Skill[] = [];
    // 40 distinct collections (2 skills each), plus make collection 0 have 130 skills total.
    for (let c = 0; c < 40; c++) {
      const url = `https://github.com/acme/repo-${String(c).padStart(2, "0")}`;
      const memberCount = c === 0 ? 130 : 2;
      for (let m = 0; m < memberCount; m++) {
        records.push({
          ...item(`c${c}-s${String(m).padStart(3, "0")}`, url),
          updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 40 - c)).toISOString(),
        });
      }
    }
    setup(records);

    const header = document.querySelector<HTMLElement>(".bookmarks-header")!;
    await waitFor(() => expect(header).toHaveTextContent("40 个合集"));
    expect(document.querySelectorAll(".skill-collection-card")).toHaveLength(SKILL_COLLECTION_BATCH_SIZE);

    const collectionMore = document.querySelector<HTMLButtonElement>(".skill-load-more")!;
    expect(collectionMore).toHaveTextContent(`已显示 ${SKILL_COLLECTION_BATCH_SIZE} / 40 个合集 · 加载更多`);
    fireEvent.click(collectionMore);
    expect(document.querySelectorAll(".skill-collection-card")).toHaveLength(40);
    expect(document.querySelector(".skill-load-more")).toBeNull();

    // Entering Repo 00 (130 skills) caps mounted skill cards to SKILL_CARD_BATCH_SIZE.
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="打开合集 Repo 00"]')!);
    expect(header).toHaveTextContent("130 条资料");
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);
    const skillMore = document.querySelector<HTMLButtonElement>(".skill-load-more")!;
    expect(skillMore).toHaveTextContent(`已显示 ${SKILL_CARD_BATCH_SIZE} / 130 个技能 · 加载更多`);
    fireEvent.click(skillMore);
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE * 2);

    // Exiting and re-entering the collection resets visible skill count back to the initial batch.
    fireEvent.click(within(document.querySelector<HTMLElement>(".skill-collection-detail-heading")!).getByText("全部技能"));
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="打开合集 Repo 00"]')!);
    expect(document.querySelectorAll(".skill-card")).toHaveLength(SKILL_CARD_BATCH_SIZE);
  });

  it("restores focus when returning from a skill located beyond the first batch", async () => {
    const records = makeSkills(130);
    const targetSkill = records[75];
    const store: SkillsStore = {
      listSkills: vi.fn().mockResolvedValue(records),
      getSkill: vi.fn().mockResolvedValue(targetSkill),
      createSkill: vi.fn(), updateSkill: vi.fn(),
      deleteSkill: vi.fn(), searchSkills: vi.fn(), updateSkillsFromSource: vi.fn(),
    };
    render(<MemoryRouter initialEntries={["/skills"]}><SkillsProvider repository={store}>
      <main className="app-content"><Routes>
        <Route path="/skills" element={<SkillsPage />} />
        <Route path="/skills/:skillId" element={<SkillDetailPage />} />
      </Routes></main>
    </SkillsProvider></MemoryRouter>);

    await waitFor(() => expect(document.querySelector(".bookmarks-header")).toHaveTextContent("130 条资料"));
    fireEvent.click(document.querySelector<HTMLButtonElement>(".skill-load-more")!);
    const targetButton = document.querySelector<HTMLButtonElement>(`[data-skill-id="${targetSkill.id}"]`)!;
    expect(targetButton).toHaveAccessibleName(`打开 ${targetSkill.name} 详情`);
    fireEvent.click(targetButton);
    fireEvent.click(await screen.findByText("返回技能库"));
    await waitFor(() => {
      const restored = document.querySelector<HTMLButtonElement>(`[data-skill-id="${targetSkill.id}"]`);
      expect(restored).not.toBeNull();
      expect(restored).toHaveFocus();
    });
  });
});
