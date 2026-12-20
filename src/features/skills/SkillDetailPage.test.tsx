import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, stat, writeFile } from "@tauri-apps/plugin-fs";
import { formatSkillContent, generateSkillDescription, generateSkillTags } from "../../shared/aiService";
import { confirmSkillAi } from "./confirmSkillAi";
import { SkillDetailPage } from "./SkillDetailPage";
import { SkillsProvider } from "./SkillsContext";
import type { Skill, SkillsStore } from "./types";

const recipient = vi.hoisted(() => ({ name: "示例服务", endpoint: "https://model.example/v1" }));
vi.mock("./confirmSkillAi", () => ({ confirmSkillAi: vi.fn().mockResolvedValue(recipient) }));
vi.mock("../../shared/aiService", () => ({ formatSkillContent: vi.fn(), generateSkillDescription: vi.fn(), generateSkillTags: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(), stat: vi.fn(), writeFile: vi.fn() }));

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

describe("SkillDetailPage validation", () => {
  it.each([["名称", "Skill 名称不能为空"], ["SKILL.md", "SKILL.md 内容不能为空"]])("把 %s 错误关联到当前字段，修正后能保存", async (label, message) => {
    const store = setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    const field = screen.getByRole("textbox", { name: label });
    fireEvent.change(field, { target: { value: "  " } });
    const submit = screen.getByRole("button", { name: "保存更改" });
    await user.click(submit);
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(message);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(store.updateSkill).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "已修改" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(submit);
    expect(store.updateSkill).toHaveBeenCalledOnce();
  });

  it.each(["保存", "导出"])("%s失败时操作区提示错误，保留草稿并可重试", async action => {
    const store = setup();
    const user = userEvent.setup();
    const saving = action === "保存";
    const failure = new Error("磁盘空间不足");
    if (saving) vi.mocked(store.updateSkill).mockRejectedValueOnce(failure);
    else {
      vi.mocked(save).mockResolvedValue("example.zip");
      vi.mocked(writeFile).mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
    }
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    const body = screen.getByRole("textbox", { name: "SKILL.md" });
    fireEvent.change(body, { target: { value: "待保存的内容" } });
    await user.click(screen.getByRole("button", { name: saving ? "保存更改" : "导出 Skill" }));
    const error = await screen.findByRole("alert");
    expect(error).toHaveTextContent("磁盘空间不足");
    expect(error.closest("header")).toBeTruthy();
    expect(body).toHaveValue("待保存的内容");
    expect(body.closest("[data-unsaved=true]")).toBeTruthy();
    const retryButton = within(error).getByRole("button", { name: "重试" + action });
    expect(retryButton).toHaveFocus();
    expect(retryButton).toHaveAccessibleDescription("磁盘空间不足");
    await user.click(retryButton);
    expect(saving ? store.updateSkill : writeFile).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    vi.mocked(save).mockReset();
    vi.mocked(writeFile).mockReset();
  });

  it.each(["保存", "导出"])("%s失败后键盘直接重试只提交一次，连续失败仍聚焦重试且保留草稿", async action => {
    const store = setup();
    const user = userEvent.setup();
    const saving = action === "保存";
    let finishSecond!: () => void;
    let failSecond!: (reason: Error) => void;
    const secondAttempt = new Promise<void>((resolve, reject) => { finishSecond = resolve; failSecond = reject; });
    if (saving) {
      vi.mocked(store.updateSkill)
        .mockRejectedValueOnce(new Error("写入超时"))
        .mockReturnValueOnce(secondAttempt)
        .mockResolvedValueOnce(undefined);
    } else {
      vi.mocked(save).mockResolvedValue("example.zip");
      vi.mocked(writeFile)
        .mockRejectedValueOnce(new Error("写入超时"))
        .mockReturnValueOnce(secondAttempt)
        .mockResolvedValueOnce(undefined);
    }
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    const nameField = screen.getByRole("textbox", { name: "名称" });
    const bodyField = screen.getByRole("textbox", { name: "SKILL.md" });
    fireEvent.change(nameField, { target: { value: "修改后标题" } });
    fireEvent.change(bodyField, { target: { value: "待保留草稿正文" } });

    const trigger = screen.getByRole("button", { name: saving ? "保存更改" : "导出 Skill" });
    trigger.focus();
    await user.keyboard("{Enter}");

    const retry1 = await screen.findByRole("button", { name: "重试" + action });
    expect(retry1).toHaveFocus();
    expect(nameField).toHaveValue("修改后标题");
    expect(bodyField).toHaveValue("待保留草稿正文");

    // Rapid synchronous click + keyboard activation must submit strictly once while in flight.
    act(() => {
      fireEvent.click(retry1);
      fireEvent.click(retry1);
      fireEvent.click(trigger);
    });
    const spy = saving ? store.updateSkill : writeFile;
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(trigger).toBeDisabled();

    // Failing again with the exact same error message keeps focus on retry button and preserves draft.
    await act(async () => {
      failSecond(new Error("写入超时"));
      await secondAttempt.catch(() => {});
    });
    const retry2 = await screen.findByRole("button", { name: "重试" + action });
    expect(retry2).toHaveFocus();
    expect(nameField).toHaveValue("修改后标题");
    expect(bodyField).toHaveValue("待保留草稿正文");

    // Third attempt triggered directly via keyboard Enter succeeds with a single submission.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("alert")).toBeNull();
    void finishSecond;
    vi.mocked(save).mockReset();
    vi.mocked(writeFile).mockReset();
  });

  it("保存失败后取消编辑会清除错误状态，重新编辑不残留旧重试按钮", async () => {
    const store = setup();
    const user = userEvent.setup();
    vi.mocked(store.updateSkill).mockRejectedValueOnce(new Error("磁盘已满"));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
      fireEvent.change(screen.getByRole("textbox", { name: "SKILL.md" }), { target: { value: "临时内容" } });
      await user.click(screen.getByRole("button", { name: "保存更改" }));
      expect(await screen.findByRole("button", { name: "重试保存" })).toHaveFocus();
      await user.click(screen.getByRole("button", { name: "取消编辑" }));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button", { name: "重试保存" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "编辑 Skill" }));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  });

  it("新建 Skill 保存失败后保留草稿且键盘重试只创建一次", async () => {
    const user = userEvent.setup();
    let finishRetry!: (id: string) => void;
    const retryPending = new Promise<string>((resolve) => { finishRetry = resolve; });
    const repository: SkillsStore = {
      getSkill: vi.fn().mockResolvedValue({ ...skill, id: "created-1", name: "新建技能", content: "# 新建正文" }),
      listSkills: vi.fn().mockResolvedValue([]),
      updateSkillsFromSource: vi.fn(),
      createSkill: vi.fn().mockRejectedValueOnce(new Error("写入失败")).mockReturnValueOnce(retryPending),
      updateSkill: vi.fn(),
      deleteSkill: vi.fn(),
      searchSkills: vi.fn(),
    };
    render(<MemoryRouter initialEntries={["/skills/new"]}><SkillsProvider repository={repository}>
      <Routes><Route path="/skills/:skillId" element={<SkillDetailPage />} /></Routes>
    </SkillsProvider></MemoryRouter>);

    const nameField = screen.getByRole("textbox", { name: "名称" });
    const bodyField = screen.getByRole("textbox", { name: "SKILL.md" });
    fireEvent.change(nameField, { target: { value: "新建技能" } });
    fireEvent.change(bodyField, { target: { value: "# 新建正文" } });
    await user.click(screen.getByRole("button", { name: "创建 Skill" }));

    const retryButton = await screen.findByRole("button", { name: "重试保存" });
    expect(retryButton).toHaveFocus();
    expect(nameField).toHaveValue("新建技能");
    expect(bodyField).toHaveValue("# 新建正文");

    act(() => {
      fireEvent.click(retryButton);
      fireEvent.click(retryButton);
    });
    expect(repository.createSkill).toHaveBeenCalledTimes(2);

    await act(async () => { finishRetry("created-1"); await retryPending; });
    expect(await screen.findByRole("heading", { name: "新建技能" })).toBeInTheDocument();
  });
});

describe("SkillDetailPage cover", () => {
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), c => c.charCodeAt(0));
  const info = (size: number) => ({ isFile: true, size }) as Awaited<ReturnType<typeof stat>>;
  const picker = () => screen.getByRole("button", { name: "选择封面" });
  const save = () => screen.getByRole("button", { name: "保存更改" });

  async function edit() {
    vi.mocked(open).mockResolvedValue("封面.jpg");
    vi.mocked(stat).mockResolvedValue(info(png.length));
    vi.mocked(readFile).mockResolvedValue(png);
    const image = document.createElement("img");
    const decode = vi.fn().mockResolvedValue(undefined);
    Object.defineProperties(image, {
      naturalWidth: { value: 1, configurable: true }, naturalHeight: { value: 1, configurable: true },
      decode: { value: decode },
    });
    vi.stubGlobal("Image", vi.fn(function () { return image; }));
    const store = setup();
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    return { store, image, decode };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(open).mockReset();
    vi.mocked(stat).mockReset();
    vi.mocked(readFile).mockReset();
  });

  it("取消编辑后迟到的图片不会污染重新打开的草稿和下次保存", async () => {
    const { store, decode } = await edit();
    let finish!: (value: Uint8Array) => void;
    const reading = new Promise<Uint8Array>(resolve => { finish = resolve; });
    vi.mocked(readFile).mockReturnValueOnce(reading);
    await act(async () => { fireEvent.click(picker()); });
    expect(readFile).toHaveBeenCalledOnce();
    expect(save()).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出 Skill" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "取消编辑" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 Skill" }));
    await act(async () => { finish(png); await reading; });
    expect(decode).not.toHaveBeenCalled();
    expect(screen.queryByRole("img", { name: /封面/ })).toBeNull();
    expect(document.querySelector("[data-unsaved=true]")).toBeNull();
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "仅改标题" } });
    await act(async () => { fireEvent.click(save()); });
    expect(store.updateSkill).toHaveBeenCalledExactlyOnceWith(skill.id, expect.objectContaining({ name: "仅改标题", coverDataUrl: null }));
  });

  it("按文件内容识别格式，解码成功后才能保存并释放临时图像", async () => {
    const { store, image, decode } = await edit();
    await act(async () => { fireEvent.click(picker()); });
    expect(decode).toHaveBeenCalledOnce();
    expect(image).not.toHaveAttribute("src");
    const cover = screen.getByRole("img", { name: "Skill 封面预览" });
    expect(cover.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(save()).toBeEnabled();
    await act(async () => { fireEvent.click(save()); });
    expect(store.updateSkill).toHaveBeenCalledWith(skill.id, expect.objectContaining({ coverDataUrl: cover.getAttribute("src") }));
  });

  it("替换封面按钮后保留键盘焦点，读取期间已转去编辑则不抢焦点", async () => {
    await edit();
    picker().focus();
    await act(async () => { fireEvent.click(picker()); });
    const remove = screen.getByRole("button", { name: "移除封面" });
    expect(remove).toHaveFocus();
    fireEvent.click(remove);
    expect(picker()).toHaveFocus();
    const name = screen.getByLabelText("名称");
    await act(async () => { fireEvent.click(picker()); name.focus(); });
    expect(screen.getByRole("button", { name: "移除封面" })).toBeInTheDocument();
    expect(name).toHaveFocus();
  });

  it("取消解码立即解除资源，旧请求不能覆盖下一次选择", async () => {
    const { image, decode } = await edit();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    decode.mockReturnValueOnce(pending);
    await act(async () => { fireEvent.click(picker()); });
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "取消读取封面" }));
    expect(image).not.toHaveAttribute("src");
    vi.mocked(readFile).mockRejectedValueOnce(new Error("unreadable"));
    await act(async () => { fireEvent.click(picker()); });
    await act(async () => { finish(); await pending; });
    expect(screen.getByRole("alert")).toHaveTextContent("无法读取封面");
    expect(screen.queryByRole("img", { name: /封面/ })).toBeNull();
    expect(save()).toBeEnabled();
  });

  it.each(["取消选择", "选择失败", "读取失败", "格式无效", "图片损坏", "文件过大", "像素过多"])("%s不写入草稿，允许重试", async scenario => {
    const { store, image, decode } = await edit();
    if (scenario === "取消选择") vi.mocked(open).mockResolvedValueOnce(null);
    if (scenario === "选择失败") vi.mocked(open).mockRejectedValueOnce(new Error("private path"));
    if (scenario === "读取失败") vi.mocked(readFile).mockRejectedValueOnce(new Error("private path"));
    if (scenario === "格式无效") vi.mocked(readFile).mockResolvedValueOnce(new Uint8Array(png.length));
    if (scenario === "图片损坏") decode.mockRejectedValueOnce(new Error("invalid"));
    if (scenario === "文件过大") vi.mocked(stat).mockResolvedValueOnce(info(16 * 1024 * 1024 + 1));
    if (scenario === "像素过多") Object.defineProperty(image, "naturalWidth", { value: 40_000_001 });
    await act(async () => { fireEvent.click(picker()); });
    if (scenario === "取消选择") expect(screen.queryByRole("alert")).toBeNull();
    else {
      expect(screen.getByRole("alert")).toHaveTextContent(/封面/);
      expect(screen.getByRole("alert")).not.toHaveTextContent("private path");
    }
    if (["取消选择", "选择失败", "文件过大"].includes(scenario)) expect(readFile).not.toHaveBeenCalled();
    if (scenario === "格式无效") expect(decode).not.toHaveBeenCalled();
    expect(image).not.toHaveAttribute("src");
    expect(screen.queryByRole("img", { name: /封面/ })).toBeNull();
    expect(document.querySelector("[data-unsaved=true]")).toBeNull();
    expect(picker()).toBeEnabled();
    expect(save()).toBeEnabled();
    expect(store.updateSkill).not.toHaveBeenCalled();
  });
});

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
    expect(screen.getByRole("region", { name: "标签建议" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "追加标签 论文" }));
    expect(screen.getByRole("button", { name: "追加标签 阅读" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "关闭建议" }));
    expect(tags).toHaveFocus();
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
    expect(field).toHaveFocus();
    expect(screen.queryByText("AI 给出的简介")).toBeNull();
    expect(field).toHaveValue(skill.description);
    await user.click(generate);
    await user.click(screen.getByRole("button", { name: "应用简介" }));
    expect(field).toHaveFocus();
    expect(field).toHaveValue("AI 给出的简介");
    expect(store.updateSkill).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "保存更改" }));
    expect(store.updateSkill).toHaveBeenCalledWith(skill.id, expect.objectContaining({ description: "AI 给出的简介" }));
  });

  it.each(["AI 校正格式", "AI 推荐标签", "AI 生成简介"])("cancels %s before invoking the model", async (name) => {
    vi.clearAllMocks();
    vi.mocked(confirmSkillAi).mockResolvedValueOnce(null);
    const user = userEvent.setup();
    const store = setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    const trigger = screen.getByRole("button", { name });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(confirmSkillAi).toHaveBeenCalledOnce();
    expect(trigger).toHaveFocus();
    expect(formatSkillContent).not.toHaveBeenCalled();
    expect(generateSkillDescription).not.toHaveBeenCalled();
    expect(generateSkillTags).not.toHaveBeenCalled();
    expect(store.updateSkill).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "保存更改" })).toBeEnabled();
  });

  it.each(["编辑正文", "取消编辑", "切换技能"])("ignores outdated consent after %s", async (action) => {
    vi.clearAllMocks();
    let finish!: (value: typeof recipient) => void;
    const pending = new Promise<typeof recipient>(resolve => { finish = resolve; });
    vi.mocked(confirmSkillAi).mockReturnValueOnce(pending);
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    fireEvent.click(screen.getByRole("button", { name: "AI 校正格式" }));
    expect(confirmSkillAi).toHaveBeenCalledWith("formatting", expect.any(Function));
    if (action === "编辑正文") {
      fireEvent.change(screen.getByDisplayValue(skill.content, { normalizer: value => value }), { target: { value: "新草稿" } });
    } else {
      fireEvent.click(screen.getByText(action));
    }
    await act(async () => { finish(recipient); await pending; });
    expect(formatSkillContent).not.toHaveBeenCalled();
  });

  it("sends the confirmed recipient only with the requested formatting operation", async () => {
    vi.clearAllMocks();
    vi.mocked(formatSkillContent).mockResolvedValueOnce({ content: "新格式" });
    const user = userEvent.setup();
    const store = setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    await user.click(screen.getByRole("button", { name: "AI 校正格式" }));
    expect(formatSkillContent).toHaveBeenCalledWith(skill.content, recipient);
    expect(await screen.findByRole("region", { name: "格式校正预览" })).toBeVisible();
    expect(screen.getByRole("region", { name: "格式校正预览" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "查看校正建议" }));
    expect(formatSkillContent).toHaveBeenCalledTimes(1);
    expect(confirmSkillAi).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "应用校正" }));
    expect(screen.getByDisplayValue("新格式")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("已应用格式校正，请保存更改");
    expect(store.updateSkill).not.toHaveBeenCalled();
  });

  it("阅读其他字段时结果不抢焦点，查看已有建议不再请求服务", async () => {
    vi.clearAllMocks();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(generateSkillDescription).mockReturnValueOnce(pending.then(() => ({ description: "建议文案" })));
    setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    await user.click(screen.getByRole("button", { name: "AI 生成简介" }));
    const name = screen.getByLabelText("名称");
    name.focus();
    await act(async () => { finish(); await pending; });
    expect(name).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "查看简介建议" }));
    expect(screen.getByRole("region", { name: "简介建议" })).toHaveFocus();
    expect(generateSkillDescription).toHaveBeenCalledOnce();
  });

  it("drops pending suggestions when the user types a description or tag", async () => {
    vi.clearAllMocks();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(generateSkillDescription).mockReturnValueOnce(pending.then(() => ({ description: "过期简介" })));
    vi.mocked(generateSkillTags).mockReturnValueOnce(pending.then(() => ({ skills: [{ id: "0", tags: ["过期"] }] })));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    fireEvent.click(screen.getByRole("button", { name: "AI 生成简介" }));
    await waitFor(() => expect(generateSkillDescription).toHaveBeenCalledWith(skill.name, skill.content, recipient));
    const field = screen.getByRole("textbox", { name: "简介" });
    fireEvent.change(field, { target: { value: "手写简介" } });
    fireEvent.click(screen.getByRole("button", { name: "AI 推荐标签" }));
    await waitFor(() => expect(generateSkillTags).toHaveBeenCalledWith(expect.any(Array), ["科研"], recipient));
    const tags = screen.getByRole("textbox", { name: "标签" });
    fireEvent.change(tags, { target: { value: "手写标签" } });
    await act(async () => { finish(); await pending; });
    expect(field).toHaveValue("手写简介");
    expect(tags).toHaveValue("手写标签");
    expect(screen.queryByRole("region", { name: /建议/ })).toBeNull();
  });

  it.each(["取消编辑", "切换技能"])("ignores a response from the previous edit after %s", async (action) => {
    vi.clearAllMocks();
    let finish!: (result: { description: string }) => void;
    const pending = new Promise<{ description: string }>((resolve) => { finish = resolve; });
    vi.mocked(generateSkillDescription).mockReturnValueOnce(pending);
    const next = { ...skill, id: "another", description: "下一项的简介" };
    setup(skill.content, vi.fn().mockResolvedValueOnce(skill).mockResolvedValue(next));
    fireEvent.click(await screen.findByRole("button", { name: "编辑 Skill" }));
    fireEvent.click(screen.getByRole("button", { name: "AI 生成简介" }));
    await waitFor(() => expect(generateSkillDescription).toHaveBeenCalledWith(skill.name, skill.content, recipient));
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
