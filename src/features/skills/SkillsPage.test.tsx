import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SkillsPage } from "./SkillsPage";
import { SkillsProvider } from "./SkillsContext";
import type { Skill, SkillsStore } from "./types";
vi.mock("../../shared/aiService", () => ({ getAiServiceConfig: vi.fn().mockResolvedValue({ configured: false }), generateSkillTags: vi.fn() }));
function item(id: string, sourceName: string): Skill {
  return { id, name: id, sourceName, description: "说明", content: "# 使用", notes: "", packageType: "markdown", packageData: null, coverDataUrl: null, isFavorite: false, tags: ["研究"], compatibility: ["Codex"], resources: [], createdAt: "old", updatedAt: "now" };
}
describe("skill library update entries", () => {
  it("updates the full collection even when search only shows one member", async () => {
    const records = [item("reader", "https://github.com/acme/skills"), item("writer", "https://github.com/acme/skills"), item("local", "local.zip")];
    const repository: SkillsStore = { listSkills: vi.fn().mockResolvedValue(records), getSkill: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(), updateSkillsFromSource: vi.fn(), deleteSkill: vi.fn(), searchSkills: vi.fn() };
    Element.prototype.scrollIntoView = vi.fn();
    render(<MemoryRouter><SkillsProvider repository={repository}><SkillsPage /></SkillsProvider></MemoryRouter>);
    expect(await screen.findByRole("button", { name: "关联来源 local" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索技能库" }), { target: { value: "reader" } });
    fireEvent.click(screen.getByRole("button", { name: "更新合集 Skills" }));
    expect(screen.getByText("2 个已有 Skill · 先读取预览，确认后保存")).toBeInTheDocument();
    expect(repository.updateSkillsFromSource).not.toHaveBeenCalled();
  });
});
