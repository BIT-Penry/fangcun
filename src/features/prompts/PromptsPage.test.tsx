import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowDraftNavigation, DraftHistoryGuard } from "../../app/useDraftGuard";
import { PromptsProvider } from "./PromptsContext";
import { PromptsPage } from "./PromptsPage";
import type { Prompt, PromptsStore } from "./types";
import { formatPromptContent } from "../../shared/aiService";

vi.mock("../../shared/aiService", () => ({
  formatPromptContent: vi.fn(),
  getAiServiceConfig: vi.fn(async () => ({ configured: true, displayName: "测试服务", baseUrl: "https://example.org/v1" })),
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

async function openFromTools(store: PromptsStore) {
  window.history.replaceState(null, "", "/tools");
  render(<BrowserRouter>
    <DraftHistoryGuard />
    <Routes>
      <Route path="/tools" element={<Link to="/prompts">从工具箱打开提示词</Link>} />
      <Route path="/prompts" element={<PromptsProvider repository={store}><PromptsPage /></PromptsProvider>} />
    </Routes>
  </BrowserRouter>);
  fireEvent.click(screen.getByText("从工具箱打开提示词"));
  fireEvent.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
  return screen.getByLabelText("提示词正文");
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PromptsPage", () => {
  it("waits for the edited prompt to be saved exactly once before history back", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    let finish!: () => void;
    const save = new Promise<void>((resolve) => { finish = resolve; });
    const store = createStore({ updatePrompt: vi.fn().mockReturnValue(save) });
    const body = await openFromTools(store);
    fireEvent.change(body, { target: { value: "刚输入的正文" } });
    act(() => window.history.back());
    await waitFor(() => expect(store.updatePrompt).toHaveBeenCalledWith(prompt.id,
      expect.objectContaining({ content: "刚输入的正文" })));
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-autosave", "true");
    expect(body).toHaveValue("刚输入的正文");
    fireEvent(window, new Event("blur"));
    await act(async () => { finish(); await save; });
    expect(await screen.findByText("从工具箱打开提示词")).toBeVisible();
    expect(store.updatePrompt).toHaveBeenCalledTimes(1);
  });

  it("restores history after a save failure and never writes abandoned text on blur or cleanup", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const store = createStore({ updatePrompt: vi.fn().mockRejectedValueOnce(new Error("disk")).mockResolvedValue(undefined) });
    const body = await openFromTools(store);
    fireEvent.change(body, { target: { value: "这次不保留" } });
    act(() => window.history.back());
    expect(await screen.findByText(/保存失败/)).toBeVisible();
    await waitFor(() => expect(window.location.pathname).toBe("/prompts"));
    expect(ask).not.toHaveBeenCalled();
    expect(body).toHaveValue("这次不保留");
    const discard = screen.getByRole("button", { name: "放弃修改" });
    ask.mockImplementationOnce(() => { window.dispatchEvent(new Event("blur")); return false; });
    await act(async () => { fireEvent.click(discard); });
    expect(body).toHaveValue("这次不保留");
    expect(store.updatePrompt).toHaveBeenCalledTimes(1);
    ask.mockImplementationOnce(() => { window.dispatchEvent(new Event("blur")); return true; });
    await act(async () => { fireEvent.click(discard); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(prompt.content)).toBeVisible();
    act(() => window.history.back());
    expect(await screen.findByText("从工具箱打开提示词")).toBeVisible();
    expect(store.updatePrompt).toHaveBeenCalledTimes(1);
  });

  it("stays in the editor when a newer revision arrives during an in-flight save", async () => {
    let finish!: () => void;
    const first = new Promise<void>((resolve) => { finish = resolve; });
    const store = createStore({ updatePrompt: vi.fn().mockReturnValueOnce(first).mockResolvedValue(undefined) });
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: "第一版" } });
    fireEvent(window, new Event("blur"));
    const leaving = allowDraftNavigation();
    fireEvent.change(body, { target: { value: "新版本，保留编辑器" } });
    await act(async () => {
      finish();
      expect(await leaving).toBe(false);
    });
    expect(store.updatePrompt).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toHaveAttribute("data-unsaved", "true");
    expect(body).toHaveValue("新版本，保留编辑器");
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).toHaveBeenCalledTimes(2);
    expect(store.updatePrompt).toHaveBeenLastCalledWith(prompt.id, expect.objectContaining({ content: "新版本，保留编辑器" }));
    expect(screen.getByRole("dialog")).not.toHaveAttribute("data-unsaved");
  });

  it.each(["", "  \n\t　"])("flags a blank body %j immediately and autosaves the corrected draft", async (blank) => {
    const store = createStore();
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: blank } });
    expect(screen.getByText("正文为空，暂未保存")).toBeVisible();
    expect(body).toBeInvalid();
    expect(body).toHaveAccessibleDescription("正文为空，暂未保存");
    fireEvent.change(screen.getByLabelText("提示词标题"), { target: { value: "新标题" } });
    expect(screen.queryByText("修改后自动保存")).toBeNull();
    expect(screen.getByRole("button", { name: "复制正文" })).toBeDisabled();
    fireEvent(window, new Event("blur"));
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-unsaved", "true");
    fireEvent.change(body, { target: { value: "补回正文" } });
    expect(body).toBeValid();
    expect(body).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText("正文为空，暂未保存")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).toHaveBeenCalledExactlyOnceWith(prompt.id,
      expect.objectContaining({ title: "新标题", content: "补回正文" }));
    expect(screen.getByText("已保存")).toBeVisible();
  });

  it("keeps a failed write visible but prevents retrying a body cleared during the write", async () => {
    let fail!: () => void;
    const first = new Promise<void>((_, reject) => { fail = () => reject(new Error("disk")); });
    const store = createStore({ updatePrompt: vi.fn().mockReturnValueOnce(first).mockResolvedValue(undefined) });
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: "保存中的正文" } });
    fireEvent(window, new Event("blur"));
    fireEvent.change(body, { target: { value: " " } });
    await act(async () => { fail(); });
    expect(screen.getByText(/保存失败/)).toBeVisible();
    expect(screen.getByText("正文为空，暂未保存")).toBeVisible();
    expect(screen.getByRole("button", { name: "重试保存" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "放弃修改" })).toBeEnabled();
    fireEvent.change(body, { target: { value: "修订正文" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).toHaveBeenCalledTimes(2);
    expect(store.updatePrompt).toHaveBeenLastCalledWith(prompt.id, expect.objectContaining({ content: "修订正文" }));
    expect(screen.getByText("已保存")).toBeVisible();
  });

  it("keeps a blank edit after cancelling history back, then discards it only on confirmation", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const store = createStore();
    const body = await openFromTools(store);
    fireEvent.change(body, { target: { value: "" } });
    act(() => window.history.back());
    await waitFor(() => {
      expect(ask).toHaveBeenCalledWith(expect.stringContaining("正文为空"));
      expect(window.location.pathname).toBe("/prompts");
    });
    expect(body).toHaveValue("");
    act(() => window.history.back());
    expect(await screen.findByText("从工具箱打开提示词")).toBeVisible();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(store.updatePrompt).not.toHaveBeenCalled();
  });

  it("pauses autosave while a native delete prompt is open and resumes on cancellation", async () => {
    let answer!: (button: string) => void;
    const confirmation = new Promise<string>((resolve) => { answer = resolve; });
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn().mockReturnValue(confirmation) });
    const store = createStore();
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: "取消删除后继续保存" } });
    fireEvent.click(screen.getByRole("button", { name: "删除提示词" }));
    fireEvent(window, new Event("blur"));
    fireEvent(window, new Event("pagehide"));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(store.updatePrompt).not.toHaveBeenCalled();
    expect(await allowDraftNavigation()).toBe(false);
    await act(async () => { answer("取消"); await confirmation; });
    expect(store.deletePrompt).not.toHaveBeenCalled();
    expect(body).toHaveValue("取消删除后继续保存");
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).toHaveBeenCalledExactlyOnceWith(prompt.id, expect.objectContaining({ content: "取消删除后继续保存" }));
  });

  it.each([true, false])("确认删除后冻结全部输入和导航，删除成功为 %s", async success => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const store = createStore({ deletePrompt: vi.fn(async () => {
      await pending;
      if (!success) throw new Error("database busy");
    }) });
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "删除提示词" })); });
    const dialog = screen.getByRole("dialog");
    expect(store.deletePrompt).toHaveBeenCalledExactlyOnceWith(prompt.id);
    expect(dialog).toHaveAttribute("data-save-pending", "true");
    expect(dialog).toHaveTextContent("删除中");
    for (const control of dialog.querySelectorAll("input,textarea,button")) expect(control).toBeDisabled();
    expect(await allowDraftNavigation()).toBe(false);
    await act(async () => finish());
    if (success) {
      expect(dialog).not.toBeInTheDocument();
    } else {
      expect(dialog).toHaveTextContent("删除失败");
      expect(dialog).not.toHaveAttribute("data-save-pending");
      expect(body).toBeEnabled();
      expect(body).toHaveValue(prompt.content);
      fireEvent.change(body, { target: { value: "失败后恢复编辑" } });
      await act(async () => { fireEvent(window, new Event("blur")); });
      expect(store.updatePrompt).toHaveBeenCalledExactlyOnceWith(prompt.id, expect.objectContaining({ content: "失败后恢复编辑" }));
    }
  });

  it("删除失败后继续自动保存草稿，写入前后保留删除错误直到重新编辑", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const store = createStore({
      deletePrompt: vi.fn().mockRejectedValue(new Error("database busy")),
      updatePrompt: vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined),
    });
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: "正在编辑的正文" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "删除提示词" })); });
    const feedback = screen.getByRole("status");
    expect(feedback).toHaveTextContent("删除失败");
    expect(store.updatePrompt).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(850); });
    expect(store.updatePrompt).toHaveBeenCalledExactlyOnceWith(prompt.id, expect.objectContaining({ content: "正在编辑的正文" }));
    expect(feedback).toHaveTextContent("删除失败");
    expect(feedback).toHaveTextContent("保存中");
    await act(async () => { finish(); await pending; });
    expect(feedback).toHaveTextContent("删除失败");
    expect(feedback).toHaveTextContent("已保存");
    expect(body).toHaveValue("正在编辑的正文");
    expect(screen.getByRole("dialog")).not.toHaveAttribute("data-unsaved");
    fireEvent.change(body, { target: { value: "继续编辑" } });
    expect(feedback).not.toHaveTextContent("删除失败");
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).toHaveBeenLastCalledWith(prompt.id, expect.objectContaining({ content: "继续编辑" }));
  });

  it("删除和保存均失败时可独立重试保存与删除", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const store = createStore({
      deletePrompt: vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined),
      updatePrompt: vi.fn().mockRejectedValueOnce(new Error("disk")).mockResolvedValue(undefined),
    });
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: "保留这一版" } });
    const remove = screen.getByRole("button", { name: "删除提示词" });
    await act(async () => { fireEvent.click(remove); });
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    const feedback = screen.getByRole("status");
    expect(feedback).toHaveTextContent("删除失败");
    expect(feedback).toHaveTextContent("保存失败");
    expect(body).toHaveValue("保留这一版");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重试保存" })); });
    expect(store.updatePrompt).toHaveBeenCalledTimes(2);
    expect(feedback).toHaveTextContent("删除失败");
    expect(feedback).toHaveTextContent("已保存");
    await act(async () => { fireEvent.click(remove); });
    expect(store.deletePrompt).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not flush an unmounted draft or leave an autosave timer behind", async () => {
    const store = createStore();
    const page = renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.change(body, { target: { value: "已放弃" } });
    page.unmount();
    await vi.advanceTimersByTimeAsync(700);
    expect(store.updatePrompt).not.toHaveBeenCalled();
  });

  it("waits for IME composition before accepting Escape, navigation, blur or delayed saves", async () => {
    const store = createStore();
    renderPage(store, "/prompts?open=prompt-1");
    const body = await screen.findByLabelText("提示词正文");
    vi.useFakeTimers();
    fireEvent.compositionStart(body);
    fireEvent.change(body, { target: { value: "pinyin" } });
    fireEvent.keyDown(body, { key: "Escape", keyCode: 229 });
    fireEvent(window, new Event("blur"));
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(await allowDraftNavigation()).toBe(false);
    expect(store.updatePrompt).not.toHaveBeenCalled();
    expect(body).toHaveValue("pinyin");
    fireEvent.compositionEnd(body);
    fireEvent.change(body, { target: { value: "拼音" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(501); });
    expect(store.updatePrompt).toHaveBeenCalledExactlyOnceWith(prompt.id, expect.objectContaining({ content: "拼音" }));
  });

  it("cycles Tab between editor controls and restores focus to the opener", async () => {
    const user = userEvent.setup();
    renderPage(createStore());
    const opener = await screen.findByRole("button", { name: "查看 论文摘要" });
    await user.click(opener);
    const close = screen.getByRole("button", { name: "关闭" });
    const notes = screen.getByLabelText("备注");
    expect(screen.getByLabelText("提示词标题")).toHaveFocus();
    notes.focus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(notes).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(opener).toHaveFocus();
  });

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

  it("先说明校正接收方与完整正文，取消不发送也不改稿", async () => {
    const user = userEvent.setup();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.mocked(formatPromptContent).mockClear();
    renderPage(createStore());
    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const action = screen.getByRole("button", { name: "AI 校正格式" });
    expect(action).toHaveAccessibleDescription(/完整正文/);
    await user.click(action);
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.stringMatching(/完整正文.*测试服务.*example.org/)));
    expect(formatPromptContent).not.toHaveBeenCalled();
    expect(screen.getByLabelText("提示词正文")).toHaveValue(prompt.content);
  });

  it("previews AI format corrections before applying them", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    const store = createStore();
    vi.mocked(formatPromptContent).mockResolvedValueOnce({
      content: "# 任务\n\n- Summarize the following paper.",
    });
    renderPage(store);

    await user.click(await screen.findByRole("button", { name: "查看 论文摘要" }));
    const dialog = screen.getByRole("dialog", { name: "编辑提示词" });
    await user.click(within(dialog).getByRole("button", { name: "AI 校正格式" }));

    expect(formatPromptContent).toHaveBeenCalledWith("Summarize the following paper.", { name: "测试服务", endpoint: "https://example.org/v1" });
    expect(await within(dialog).findByRole("region", { name: "格式校正预览" })).toHaveTextContent("# 任务");
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("Summarize the following paper.");

    await user.click(within(dialog).getByRole("button", { name: "应用格式" }));
    expect(within(dialog).getByLabelText("提示词正文")).toHaveValue("# 任务\n\n- Summarize the following paper.");
    await waitFor(() => expect(store.updatePrompt).toHaveBeenCalledWith("prompt-1", expect.objectContaining({
      content: "# 任务\n\n- Summarize the following paper.",
    })), { timeout: 2000 });
  });

  it("keeps the original prompt when AI format correction fails", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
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
    expect(within(dialog).getByLabelText("提示词正文")).toBeValid();
    expect(within(dialog).getByText("输入正文后自动保存")).toBeVisible();
    await user.type(within(dialog).getByLabelText("提示词标题"), "代码审查");
    expect(within(dialog).getByText("正文为空，暂未保存")).toBeVisible();
    await user.type(within(dialog).getByLabelText("提示词正文"), "Review this change.");
    window.dispatchEvent(new Event("blur"));
    await waitFor(() => expect(store.createPrompt).toHaveBeenCalledWith(expect.objectContaining({
      title: "代码审查",
      content: "Review this change.",
    })), { timeout: 2000 });
    expect(await within(dialog).findByText("已保存")).toBeInTheDocument();
  });
});
