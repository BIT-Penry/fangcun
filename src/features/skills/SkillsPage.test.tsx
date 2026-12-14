import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { generateSkillTags, getAiServiceConfig } from "../../shared/aiService";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SkillsPage } from "./SkillsPage";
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

describe("skill library update entries", () => {
  it.each([true, false])("only opens a completed import when still on the original page (left: %s)", async (left) => {
    const imported = item("reader", "SKILL.md");
    const store: SkillsStore = {
      listSkills: vi.fn().mockResolvedValue([]), getSkill: vi.fn().mockResolvedValue(imported),
      createSkill: vi.fn().mockResolvedValue(imported.id), updateSkill: vi.fn(),
      deleteSkill: vi.fn(), searchSkills: vi.fn(), updateSkillsFromSource: vi.fn(),
    };
    let finish!: () => void;
    vi.mocked(fetchGithubSkill).mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ filename: "read.md", data: new TextEncoder().encode("# 读取文档"), preferredSkillPath: null });
    }));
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
      if (left) {
        fireEvent.click(screen.getByRole("link", { name: "书签" }));
        const input = screen.getByLabelText("标题");
        input.focus();
        fireEvent.change(input, { target: { value: "未保存的书签" } });
      }
      await act(async () => finish());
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
    vi.mocked(getAiServiceConfig).mockResolvedValue({
      configured: true, displayName: "测试", provider: "custom", baseUrl: "", model: "",
    });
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
});
