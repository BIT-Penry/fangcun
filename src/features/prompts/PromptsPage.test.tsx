import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { PromptsProvider } from "./PromptsContext";
import { PromptsPage } from "./PromptsPage";
import type { Prompt, PromptsStore } from "./types";
import { formatPromptContent } from "../../shared/aiService";

vi.mock("../../shared/aiService", () => ({
  formatPromptContent: vi.fn(),
}));

const prompt: Prompt = {
  id: "prompt-1",
  title: "论文摘要",
  content: "Summarize the following paper.",
  notes: "用于精读",
  isFavorite: true,
  tags: ["研究"],
  createdAt: "2026-08-21T00:00:00.000Z",
  updatedAt: "2026-08-21T00:00:00.000Z",
};

function createStore(overrides: Partial<PromptsStore> = {}): PromptsStore {
  return {
    listPrompts: vi.fn().mockResolvedValue([prompt]),
    createPrompt: vi.fn().mockResolvedValue("prompt-new"),
    updatePrompt: vi.fn().mockResolvedValue(undefined),
    deletePrompt: vi.fn().mockResolvedValue(undefined),
    searchPrompts: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function renderPage(store: PromptsStore, route = "/prompts") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <PromptsProvider repository={store}><PromptsPage /></PromptsProvider>
    </MemoryRouter>,
  );
}

describe("PromptsPage", () => {
  it("opens the exact prompt selected from the homepage", async () => {
    window.sessionStorage.setItem("fangcun:prompts:search", JSON.stringify("无结果"));
    renderPage(createStore(), "/prompts?open=prompt-1");

    const dialog = await screen.findByRole("dialog", { name: "编辑提示词" });
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("Summarize the following paper.");
  });

  it("opens a fresh draft once and keeps editing it when quick add fires during a save", async () => {
    let finish!: (id: string) => void;
    const create = new Promise<string>((resolve) => { finish = resolve; });
    const store = createStore({ createPrompt: vi.fn().mockReturnValue(create) });
    renderPage(store, "/prompts?new=1");
    const body = await screen.findByLabelText("提示词正文");
    fireEvent.change(body, { target: { value: "草稿 A" } });
    fireEvent(window, new CustomEvent("fangcun:quick-add"));
    expect(body).toHaveValue("草稿 A");
    fireEvent(window, new Event("blur"));
    expect(screen.getByRole("dialog")).toHaveAttribute("data-unsaved", "true");
    fireEvent(window, new CustomEvent("fangcun:quick-add"));
    expect(body).toHaveValue("草稿 A");
    fireEvent.change(body, { target: { value: "草稿 A 的补充" } });
    await act(async () => { finish("a"); await create; });
    await waitFor(() => expect(store.updatePrompt).toHaveBeenCalledWith("a",
      expect.objectContaining({ content: "草稿 A 的补充" })));
    expect(store.createPrompt).toHaveBeenCalledTimes(1);
  });

  it("retains a failed draft on close and allows an explicit retry", async () => {
    const user = userEvent.setup();
    const store = createStore({ createPrompt: vi.fn().mockRejectedValueOnce(new Error("write")).mockResolvedValue("a") });
    renderPage(store, "/prompts?new=1");
    await user.type(await screen.findByLabelText("提示词正文"), "留在编辑器");
    await user.keyboard("{Escape}");
    expect(await screen.findByText(/保存失败/)).toBeInTheDocument();
    expect(screen.getByLabelText("提示词正文")).toHaveValue("留在编辑器");
    await user.click(screen.getByRole("button", { name: "重试保存" }));
    expect(await screen.findByText("已保存")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.createPrompt).toHaveBeenCalledTimes(2);
  });

  it("distinguishes an unreadable library from an empty one", async () => {
    renderPage(createStore({ listPrompts: vi.fn().mockRejectedValue(new Error("read")) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取");
    expect(screen.queryByText("提示词库还是空的")).toBeNull();
  });

  it("closes a clean editor when viewing all results in the same module", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/prompts?open=prompt-1"]}>
        <Link to="/prompts?q=摘要">查看全部</Link>
        <PromptsProvider repository={createStore()}><PromptsPage /></PromptsProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("dialog");
    await user.click(screen.getByText("查看全部"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveValue("摘要");
  });

  it.each(["?q=临时", "?untagged=1"])("opens %s independently from previous filters", async (query) => {
    window.sessionStorage.setItem("fangcun:prompts:favorites", "true");
    window.sessionStorage.setItem("fangcun:prompts:tag", JSON.stringify("研究"));
    const untagged = { ...prompt, id: "p2", title: "临时记录", tags: [], isFavorite: false };
    renderPage(createStore({ listPrompts: vi.fn().mockResolvedValue([prompt, untagged]) }), "/prompts" + query);
    expect(await screen.findByRole("button", { name: "查看 临时记录" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看 论文摘要" })).toBeNull();
  });

  it("filters and opens a saved prompt", async () => {
    const user = userEvent.setup();
    renderPage(createStore());
    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const dialog = screen.getByRole("dialog", { name: "编辑提示词" });
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("Summarize the following paper.");
    await user.click(within(dialog).getByRole("button", { name: "关闭" }));
    await user.type(screen.getByRole("searchbox", { name: "搜索提示词" }), "不存在");
    expect(screen.getByText("没有符合条件的提示词")).toBeInTheDocument();
  });

  it("reopens an ordinary new prompt hidden by the favorites filter without changing either", async () => {
    const user = userEvent.setup();
    const added = { ...prompt, id: "prompt-new", title: "", content: "草稿正文", isFavorite: false };
    const store = createStore({ listPrompts: vi.fn().mockResolvedValueOnce([prompt]).mockResolvedValue([prompt, added]) });
    renderPage(store);
    const favorites = screen.getByRole("button", { name: "收藏" });
    await user.click(favorites);
    await user.click(screen.getByRole("button", { name: "新建提示词" }));
    await user.type(screen.getByLabelText("提示词正文"), added.content);
    await user.click(screen.getByRole("button", { name: "关闭" }));
    expect(await screen.findByText("已保存，当前筛选未显示")).toBeVisible();
    expect(store.createPrompt).toHaveBeenCalledWith(expect.objectContaining({ isFavorite: false }));
    expect(favorites).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "查看" }));
    expect(screen.getByLabelText("提示词正文")).toHaveValue(added.content);
    expect(store.updatePrompt).not.toHaveBeenCalled();
  });

  it("groups the library by tags and keeps untagged prompts visible", async () => {
    const user = userEvent.setup();
    const untagged = { ...prompt, id: "prompt-2", title: "临时想法", tags: [], isFavorite: false, updatedAt: "2026-10-01T00:00:00.000Z" };
    const tagged = { ...prompt, tags: ["研究", "写作"] };
    renderPage(createStore({ listPrompts: vi.fn().mockResolvedValue([tagged, untagged]) }));

    const recent = await screen.findAllByRole("article");
    expect(recent).toHaveLength(2);
    expect(recent[0]).toHaveTextContent("临时想法");
    await user.click(screen.getByRole("button", { name: "按标签分组" }));
    expect(await screen.findByRole("heading", { name: "研究" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "写作" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "未分类" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "查看 论文摘要" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "查看 临时想法" })).toBeInTheDocument();
    expect(screen.queryByText("把好用的表达留下来")).not.toBeInTheDocument();
  });

  it("previews Markdown without loading remote images or changing the source", async () => {
    const user = userEvent.setup();
    const content = "# 标题\n\n![示例](https://example.com/sample.png)";
    const store = createStore({ listPrompts: vi.fn().mockResolvedValue([{ ...prompt, content }]) });
    renderPage(store, "/prompts?open=prompt-1");
    await user.click(await screen.findByRole("button", { name: "预览" }));
    expect(screen.getByRole("heading", { name: "标题" })).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByLabelText("提示词正文")).toHaveValue(content);
    expect(store.updatePrompt).not.toHaveBeenCalled();
  });

  it("reuses existing tags and creates new tags", async () => {
    const user = userEvent.setup();
    const writingPrompt = { ...prompt, id: "prompt-2", title: "写作助手", tags: ["写作"], isFavorite: false };
    const store = createStore({ listPrompts: vi.fn().mockResolvedValue([prompt, writingPrompt]) });
    renderPage(store);

    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const dialog = screen.getByRole("dialog", { name: "编辑提示词" });
    const tagInput = within(dialog).getByRole("textbox", { name: "搜索或新建标签" });
    await user.click(tagInput);
    const writingTag = within(dialog).getByRole("checkbox", { name: "写作" });
    await user.click(writingTag);
    expect(writingTag).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "研究" })).toBeChecked();
    await user.type(tagInput, "灵感");
    await user.click(within(dialog).getByRole("button", { name: "创建“灵感”" }));
    window.dispatchEvent(new Event("blur"));

    await waitFor(() => expect(store.updatePrompt).toHaveBeenCalledWith("prompt-1", expect.objectContaining({
      tags: ["研究", "写作", "灵感"],
    })), { timeout: 2000 });
    expect(within(dialog).getByRole("button", { name: "移除标签 灵感" })).toBeInTheDocument();
  });

  it("copies the prompt body with one click", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderPage(createStore());

    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const dialog = screen.getByRole("dialog", { name: "编辑提示词" });
    await user.click(within(dialog).getByRole("button", { name: "复制正文" }));

    expect(writeText).toHaveBeenCalledWith("Summarize the following paper.");
    expect(within(dialog).getByRole("button", { name: "已复制" })).toBeInTheDocument();
  });

  it("copies a prompt directly from its library card without opening the editor", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderPage(createStore());

    await user.click(await screen.findByRole("button", { name: "复制 论文摘要 的正文" }));

    expect(writeText).toHaveBeenCalledWith("Summarize the following paper.");
    expect(screen.getByRole("button", { name: "复制 论文摘要 的正文" })).toHaveTextContent("已复制");
    expect(screen.queryByRole("dialog", { name: "编辑提示词" })).not.toBeInTheDocument();
  });

  it("previews AI format corrections before applying them", async () => {
    const user = userEvent.setup();
    const store = createStore();
    vi.mocked(formatPromptContent).mockResolvedValueOnce({
      content: "# 任务\n\n- Summarize the following paper.",
    });
    renderPage(store);

    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const dialog = screen.getByRole("dialog", { name: "编辑提示词" });
    await user.click(within(dialog).getByRole("button", { name: "AI 校正格式" }));

    expect(formatPromptContent).toHaveBeenCalledWith("Summarize the following paper.");
    expect(await within(dialog).findByRole("region", { name: "格式校正预览" })).toHaveTextContent("# 任务");
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("Summarize the following paper.");

    await user.click(within(dialog).getByRole("button", { name: "应用格式" }));
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("# 任务\n\n- Summarize the following paper.");
    await waitFor(() => expect(store.updatePrompt).toHaveBeenCalledWith("prompt-1", expect.objectContaining({
      content: "# 任务\n\n- Summarize the following paper.",
    })), { timeout: 2000 });
  });

  it("keeps the original prompt when AI format correction fails", async () => {
    const user = userEvent.setup();
    vi.mocked(formatPromptContent).mockRejectedValueOnce(new Error("请先在设置中配置 AI 服务"));
    renderPage(createStore());

    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const dialog = screen.getByRole("dialog", { name: "编辑提示词" });
    await user.click(within(dialog).getByRole("button", { name: "AI 校正格式" }));

    expect(await within(dialog).findByText("请先在设置中配置 AI 服务")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("Summarize the following paper.");
    expect(within(dialog).queryByRole("region", { name: "格式校正预览" })).not.toBeInTheDocument();
  });

  it("creates a prompt after the autosave delay", async () => {
    const user = userEvent.setup();
    const store = createStore({ listPrompts: vi.fn().mockResolvedValue([]) });
    renderPage(store);
    await user.click(screen.getByRole("button", { name: "新建提示词" }));
    const dialog = screen.getByRole("dialog", { name: "新建提示词" });
    await user.type(within(dialog).getByLabelText("提示词标题"), "代码审查");
    await user.type(within(dialog).getByLabelText("提示词正文"), "Review this change.");
    window.dispatchEvent(new Event("blur"));
    await waitFor(() => expect(store.createPrompt).toHaveBeenCalledWith(expect.objectContaining({
      title: "代码审查",
      content: "Review this change.",
    })), { timeout: 2000 });
    expect(await within(dialog).findByText("已保存")).toBeInTheDocument();
  });
});
