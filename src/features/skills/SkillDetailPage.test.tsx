import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { generateSkillDescription, generateSkillTags } from "../../shared/aiService";
import { SkillDetailPage } from "./SkillDetailPage";
import { SkillsProvider } from "./SkillsContext";
import type { Skill, SkillsStore } from "./types";

vi.mock("../../shared/aiService", () => ({ generateSkillDescription: vi.fn(), generateSkillTags: vi.fn() }));

const skill: Skill = {
  id: "example", name: "figure-skill", description: "帮助研究者选择图表并生成可重复的科学绘图。".repeat(20),
  content: "# 绘图指南\n\n## 准备数据\n\n检查缺失值。\n\n```python\nprint('ready')\n```\n\n## 导出图表\n\n保留矢量版本。\n\n## 导出图表\n\n另一种格式。",
  notes: "", sourceName: "SKILL.md", packageType: "markdown", packageData: null,
  coverDataUrl: null, isFavorite: false, tags: ["科研"], compatibility: ["Codex"], resources: [],
  createdAt: "2026-10-13", updatedAt: "2026-10-13",
};

function setup(content = skill.content, getSkill = vi.fn().mockResolvedValue({ ...skill, content })) {
  const repository: SkillsStore = {
    getSkill, listSkills: vi.fn().mockResolvedValue([]),
    updateSkillsFromSource: vi.fn(), createSkill: vi.fn(), updateSkill: vi.fn(), deleteSkill: vi.fn(), searchSkills: vi.fn(),
  };
  render(<MemoryRouter initialEntries={["/skills/example"]}><SkillsProvider repository={repository}>
    <Link to="/skills/another">切换技能</Link>
    <Routes><Route path="/skills/:skillId" element={<SkillDetailPage />} /></Routes>
  </SkillsProvider></MemoryRouter>);
  return repository;
}

describe("SkillDetailPage reader", () => {
  it("never exposes the previous skill's actions when a new ID fails to load", async () => {
    const next = { ...skill, id: "another", name: "next" };
    setup(skill.content, vi.fn().mockResolvedValueOnce(skill).mockRejectedValueOnce(new Error("read")).mockResolvedValue(next));
    await screen.findByRole("heading", { name: skill.name });
    fireEvent.click(screen.getByText("切换技能"));
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取");
    expect(screen.queryByText(skill.name)).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑 Skill" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("heading", { name: next.name })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a late previous read when saving the next skill", async () => {
    let finish!: (skill: Skill) => void;
    const pending = new Promise<Skill>((resolve) => { finish = resolve; });
    const next = { ...skill, id: "another", name: "next", content: "next body" };
    const store = setup(skill.content, vi.fn().mockReturnValueOnce(pending).mockResolvedValue(next));
    fireEvent.click(screen.getByText("切换技能"));
    await screen.findByRole("heading", { name: next.name });
    await act(async () => { finish(skill); await pending; });
    fireEvent.click(screen.getByRole("button", { name: "编辑 Skill" }));
    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    await screen.findByText("更改已保存");
    expect(store.updateSkill).toHaveBeenCalledWith(next.id, expect.objectContaining({ content: next.content }));
  });

  it("preserves typed separators and adds suggested tags only when requested and saved", async () => {
    const user = userEvent.setup();
    vi.mocked(generateSkillTags).mockResolvedValueOnce({ skills: [{ id: "0", tags: ["论文", "阅读"] }] });
    const store = setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    const tags = screen.getByRole("textbox", { name: "标签" });
    await user.type(tags, ",写作，校正");
    expect(tags).toHaveValue("科研,写作，校正");
    expect(generateSkillTags).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "AI 推荐标签" }));
    expect(tags).toHaveValue("科研,写作，校正");
    await user.click(screen.getByRole("button", { name: "追加标签 论文" }));
    await user.click(screen.getByRole("button", { name: "关闭建议" }));
    expect(tags).toHaveValue("科研, 写作, 校正, 论文");
    expect(store.updateSkill).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "保存更改" }));
    expect(store.updateSkill).toHaveBeenCalledWith(skill.id, expect.objectContaining({
      tags: ["科研", "写作", "校正", "论文"], description: skill.description,
    }));
  });

  it("explains each AI action without sending content or saving the draft", async () => {
    vi.clearAllMocks();
    const user = userEvent.setup();
    const store = setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    expect(screen.getByRole("button", { name: "AI 生成简介" })).toHaveAccessibleDescription(/名称和正文前 12,000 字/);
    expect(screen.getByRole("button", { name: "AI 校正格式" })).toHaveAccessibleDescription(/完整正文/);
    expect(screen.getByRole("button", { name: "AI 推荐标签" })).toHaveAccessibleDescription(/1,500 字和前 100 个标签/);
    const scope = screen.getByText(/向服务商发送哪些内容/);
    expect(screen.getByText(/校正格式会发送/)).not.toBeVisible();
    await user.click(scope);
    expect(screen.getByText(/校正格式会发送/)).toBeVisible();
    expect(store.updateSkill).not.toHaveBeenCalled();
    expect(generateSkillDescription).not.toHaveBeenCalled();
    expect(generateSkillTags).not.toHaveBeenCalled();
  });

  it("leaves the description unchanged until the suggestion is explicitly applied", async () => {
    const user = userEvent.setup();
    vi.mocked(generateSkillDescription).mockResolvedValue({ description: "AI 给出的简介" });
    const store = setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    const field = screen.getByRole("textbox", { name: "简介" });
    const generate = screen.getByRole("button", { name: "AI 生成简介" });
    await user.click(generate);
    expect(screen.getByText("AI 给出的简介")).toBeInTheDocument();
    expect(field).toHaveValue(skill.description);
    await user.click(screen.getByRole("button", { name: "保留原简介" }));
    expect(screen.queryByText("AI 给出的简介")).toBeNull();
    expect(field).toHaveValue(skill.description);
    await user.click(generate);
    await user.click(screen.getByRole("button", { name: "应用简介" }));
    expect(field).toHaveValue("AI 给出的简介");
    expect(store.updateSkill).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "保存更改" }));
    expect(store.updateSkill).toHaveBeenCalledWith(skill.id, expect.objectContaining({ description: "AI 给出的简介" }));
  });

  it("drops pending suggestions when the user types a description or tag", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(generateSkillDescription).mockReturnValueOnce(pending.then(() => ({ description: "过期简介" })));
    vi.mocked(generateSkillTags).mockReturnValueOnce(pending.then(() => ({ skills: [{ id: "0", tags: ["过期"] }] })));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    fireEvent.click(screen.getByRole("button", { name: "AI 生成简介" }));
    const field = screen.getByRole("textbox", { name: "简介" });
    fireEvent.change(field, { target: { value: "手写简介" } });
    fireEvent.click(screen.getByRole("button", { name: "AI 推荐标签" }));
    const tags = screen.getByRole("textbox", { name: "标签" });
    fireEvent.change(tags, { target: { value: "手写标签" } });
    await act(async () => { finish(); await pending; });
    expect(field).toHaveValue("手写简介");
    expect(tags).toHaveValue("手写标签");
    expect(screen.queryByRole("region", { name: /建议/ })).toBeNull();
  });

  it.each(["取消编辑", "切换技能"])("ignores a response from the previous edit after %s", async (action) => {
    let finish!: (result: { description: string }) => void;
    const pending = new Promise<{ description: string }>((resolve) => { finish = resolve; });
    vi.mocked(generateSkillDescription).mockReturnValueOnce(pending);
    const next = { ...skill, id: "another", description: "下一项的简介" };
    setup(skill.content, vi.fn().mockResolvedValueOnce(skill).mockResolvedValue(next));
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    fireEvent.click(screen.getByRole("button", { name: "AI 生成简介" }));
    fireEvent.click(screen.getByText(action));
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    await act(async () => { finish({ description: "过期简介" }); await pending; });
    expect(screen.queryByRole("region", { name: "简介建议" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "简介" })).toHaveValue(action === "取消编辑" ? skill.description : next.description);
  });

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

  it("omits a matching first heading from preview and outline but keeps the original Markdown", async () => {
    const source = "---\nname: figure-skill\n---\n\n# **figure-skill**\n\n## 说明\n\n# 保留标题";
    const repository = setup(source);
    const navs = await screen.findAllByRole("navigation", { name: "文档目录" });
    expect(screen.getAllByRole("heading", { name: skill.name })).toHaveLength(1);
    expect(within(navs[0]).queryByRole("link", { name: skill.name })).toBeNull();
    expect(within(navs[0]).getByRole("link", { name: "保留标题" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "编辑 Skill" }));
    expect(screen.getByLabelText("SKILL.md")).toHaveValue(source);
    expect(repository.updateSkill).not.toHaveBeenCalled();
  });

  it("keeps a different first H1 and a later heading that matches the name", async () => {
    setup("# Figure-skill\n\n# figure-skill");
    const navs = await screen.findAllByRole("navigation", { name: "文档目录" });
    expect(within(navs[0]).getByRole("link", { name: "Figure-skill" })).toBeInTheDocument();
    expect(within(navs[0]).getByRole("link", { name: "figure-skill" })).toBeInTheDocument();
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

it("取消编辑时可选择保留未保存的技能草稿", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const repository = setup();
  await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
  const field = screen.getByRole("textbox", { name: "简介" });
  fireEvent.change(field, { target: { value: "这段简介尚未保存" } });
  await user.click(screen.getByRole("button", { name: "取消编辑" }));
  expect(field).toHaveValue("这段简介尚未保存");
  await user.click(screen.getByRole("button", { name: "取消编辑" }));
  expect(screen.queryByDisplayValue("这段简介尚未保存")).toBeNull();
  expect(repository.updateSkill).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledTimes(2);
  confirm.mockRestore();
});

it("查看带插图的技能时不请求外部图片，删除失败保留详情并可重试", async () => {
  const user = userEvent.setup();
  const store = setup("![示意图](https://example.org/asset.png)");
  vi.mocked(store.deleteSkill).mockRejectedValue(new Error("busy"));
  const ask = vi.spyOn(window, "confirm").mockResolvedValue(true);
  const button = await screen.findByRole("button", { name: /加载外部图片.*example.org/ });
  expect(screen.queryByRole("img", { name: "示意图" })).toBeNull();
  await user.click(button);
  expect(screen.getByRole("img", { name: "示意图" })).toHaveAttribute("src", "https://example.org/asset.png");
  await user.click(screen.getByRole("button", { name: "删除 Skill" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("删除 Skill 失败");
  expect(screen.getByRole("alert")).toHaveFocus();
  expect(screen.getByRole("heading", { name: skill.name })).toBeVisible();
  expect(screen.getByRole("button", { name: "删除 Skill" })).toBeEnabled();
  ask.mockRestore();
});
