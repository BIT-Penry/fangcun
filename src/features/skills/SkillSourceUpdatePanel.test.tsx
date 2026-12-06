import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { SkillSourceUpdatePanel } from "./SkillSourceUpdatePanel";
import { SkillsProvider } from "./SkillsContext";
import { fetchGithubSkill } from "./github";
import type { Skill, SkillsStore } from "./types";
vi.mock("./github", () => ({ fetchGithubSkill: vi.fn() }));
const current: Skill = { id: "one", name: "figure", content: "---\nname: figure\n---\n本地修改", description: "原简介", notes: "保留备注", sourceName: "https://github.com/acme/skills", packageType: "markdown", packageData: null, coverDataUrl: null, isFavorite: true, tags: ["研究"], compatibility: ["Codex"], resources: [], createdAt: "old", updatedAt: "now" };
function setup(skills = [current]) {
  const save = vi.fn().mockResolvedValue(undefined);
  const applied = vi.fn().mockResolvedValue(undefined);
  const repository: SkillsStore = { listSkills: vi.fn().mockResolvedValue(skills), getSkill: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(), updateSkillsFromSource: save, deleteSkill: vi.fn(), searchSkills: vi.fn() };
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(fetchGithubSkill).mockResolvedValue({ filename: "skills.zip", data: zipSync({ "SKILL.md": strToU8("---\nname: figure\ndescription: 来源简介\n---\n来源正文"), "assets/preview.png": new Uint8Array([1, 2, 3]) }), preferredSkillPath: null });
  render(<SkillsProvider repository={repository}><SkillSourceUpdatePanel targets={skills} onClose={vi.fn()} onApplied={applied} /></SkillsProvider>);
  return { save, applied, repository };
}
describe("source update review", () => {
  it("previews before writing, preserving local text and filling the cover on confirmation", async () => {
    const { save } = setup();
    fireEvent.click(screen.getByRole("button", { name: "读取更新" }));
    const apply = await screen.findByRole("button", { name: "确认更新 1 个 Skill" });
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "使用来源正文与简介，替换当前内容" })).not.toBeChecked();
    fireEvent.click(apply);
    await waitFor(() => expect(save).toHaveBeenCalledWith([expect.objectContaining({ id: "one", content: current.content, coverDataUrl: expect.stringContaining("data:image/png;base64,"), expectedUpdatedAt: "now" })]));
  });
  it("uses upstream text only after the user chooses it", async () => {
    const { save } = setup();
    fireEvent.click(screen.getByRole("button", { name: "读取更新" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "使用来源正文与简介，替换当前内容" }));
    fireEvent.click(screen.getByRole("button", { name: "确认更新 1 个 Skill" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith([expect.objectContaining({ content: expect.stringContaining("来源正文") })]));
  });
  it("allows source association and explicit mapping without creating duplicates", async () => {
    const { save, repository } = setup([{ ...current, name: "旧名称", content: "旧正文", sourceName: "old.zip" }]);
    fireEvent.change(screen.getByRole("textbox", { name: "GitHub 来源" }), { target: { value: "https://github.com/acme/skills.git" } });
    fireEvent.click(screen.getByRole("button", { name: "读取更新" }));
    expect(await screen.findByRole("button", { name: "确认更新 0 个 Skill" })).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: "旧名称 对应来源 Skill" }), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "确认更新 1 个 Skill" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith([expect.objectContaining({ id: "one", sourceName: "https://github.com/acme/skills" })]));
    expect(repository.createSkill).not.toHaveBeenCalled();
  });
  it("does not write on download failure", async () => {
    const { save } = setup();
    vi.mocked(fetchGithubSkill).mockRejectedValueOnce("下载超时");
    fireEvent.click(screen.getByRole("button", { name: "读取更新" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("下载超时");
    expect(save).not.toHaveBeenCalled();
  });
  it("keeps review open when a stale preview is rejected", async () => {
    const { save, applied } = setup();
    save.mockRejectedValueOnce(new Error("部分 Skill 已被修改或删除"));
    fireEvent.click(screen.getByRole("button", { name: "读取更新" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认更新 1 个 Skill" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("已被修改或删除");
    expect(applied).not.toHaveBeenCalled();
  });
});
