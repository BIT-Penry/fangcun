import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SkillDetailPage } from "./SkillDetailPage";
import { SkillsProvider } from "./SkillsContext";
import type { Skill, SkillsStore } from "./types";

const skill: Skill = {
  id: "example", name: "figure-skill", description: "帮助研究者选择图表并生成可重复的科学绘图。".repeat(20),
  content: "# 绘图指南\n\n## 准备数据\n\n检查缺失值。\n\n```python\nprint('ready')\n```\n\n## 导出图表\n\n保留矢量版本。\n\n## 导出图表\n\n另一种格式。",
  notes: "", sourceName: "SKILL.md", packageType: "markdown", packageData: null,
  coverDataUrl: null, isFavorite: false, tags: ["科研"], compatibility: ["Codex"], resources: [],
  createdAt: "2026-10-13", updatedAt: "2026-10-13",
};

function setup(content = skill.content) {
  const repository: SkillsStore = {
    getSkill: vi.fn().mockResolvedValue({ ...skill, content }), listSkills: vi.fn().mockResolvedValue([]),
    updateSkillsFromSource: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(), deleteSkill: vi.fn(), searchSkills: vi.fn(),
  };
  render(<MemoryRouter initialEntries={["/skills/example"]}><SkillsProvider repository={repository}>
    <Routes><Route path="/skills/:skillId" element={<SkillDetailPage />} /></Routes>
  </SkillsProvider></MemoryRouter>);
  return repository;
}

describe("SkillDetailPage reader", () => {
  it("expands and collapses long descriptions without changing the saved skill", async () => {
    const repository = setup();
    const toggle = await screen.findByRole("button", { name: "展开简介" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "收起简介" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(skill.description)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(repository.updateSkill).not.toHaveBeenCalled();
  });

  it("navigates to distinct headings even when their names repeat", async () => {
    setup();
    const navs = await screen.findAllByRole("navigation", { name: "文档目录" });
    const links = within(navs[navs.length - 1]).getAllByRole("link", { name: "导出图表" });
    expect(links[0].getAttribute("href")).not.toBe(links[1].getAttribute("href"));
    const target = document.querySelector(links[1].getAttribute("href")!) as HTMLElement;
    target.scrollIntoView = vi.fn();
    fireEvent.click(links[1]);
    expect(target.scrollIntoView).toHaveBeenCalled();
    expect(target).toHaveFocus();
    expect(links[1]).toHaveAttribute("aria-current", "location");
  });

  it("copies only code and reports clipboard failure", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "复制代码" }));
    expect(await screen.findByRole("button", { name: "已复制" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("print('ready')\n");
    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: "已复制" }));
    expect(await screen.findByRole("button", { name: "复制失败，请重试" })).toBeInTheDocument();
  });

  it("omits the table of contents for plain text", async () => {
    setup("没有标题的简短说明。");
    await screen.findByText("没有标题的简短说明。");
    expect(screen.queryByRole("navigation", { name: "文档目录" })).not.toBeInTheDocument();
  });
});
