import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DictionaryPage } from "./DictionaryPage";
import { initializeDatabase } from "../../shared/db/database";
import { startTranslation } from "./translationService";

vi.mock("../../shared/db/database", () => ({ initializeDatabase: vi.fn() }));
vi.mock("./translationService", () => ({ startTranslation: vi.fn() }));
const execute = vi.fn();
const select = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books") ? [{ id: "default", name: "默认单词本" }, { id: "research", name: "科研" }] : []);
  execute.mockResolvedValue({ rowsAffected: 1 });
  vi.mocked(initializeDatabase).mockResolvedValue({ execute, select });
});
const show = (notebook = false) => render(<MemoryRouter><DictionaryPage notebook={notebook} /></MemoryRouter>);

function mockStorage() {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  return storage;
}

describe("dictionary workflow", () => {
  it("remembers the last opened book across visits without moving it or counting the all-words view", async () => {
    mockStorage();
    try {
      const first = show(true);
      fireEvent.click(await screen.findByRole("button", { name: /科研/ }));
      fireEvent.click(screen.getByRole("button", { name: /返回所有单词本/ }));
      fireEvent.click(screen.getByRole("button", { name: /查看全部单词/ }));
      first.unmount();
      show(true);
      const cards = await screen.findAllByRole("button", { name: /待复习/ });
      expect(cards[0]).toHaveAccessibleName(/^默认单词本 0 词/);
      expect(cards[1]).toHaveAccessibleName(/^科研 上次打开 0 词/);
      fireEvent.click(cards[0]);
      fireEvent.click(screen.getByRole("button", { name: /返回所有单词本/ }));
      expect(screen.getByRole("button", { name: /上次打开/ })).toHaveAccessibleName(/^默认单词本 上次打开/);
      expect(execute).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("prefills a reading lookup without sending its context until requested", async () => {
    render(<MemoryRouter><DictionaryPage embedded initialTerm="policy" initialContext="The policy controls a UAV." /></MemoryRouter>);
    await waitFor(() => expect(select).toHaveBeenCalled());
    expect(screen.getByLabelText("单词、短语或缩写")).toHaveValue("policy");
    expect(screen.getByLabelText("原句（可选）")).toHaveValue("The policy controls a UAV.");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(startTranslation).not.toHaveBeenCalled();
  });
  it("opens a card, renames it in a dialog and keeps a failed rename editable", async () => {
    const books = [{ id: "research", name: "科研" }];
    select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books") ? [...books] : []);
    let fail!: (error: Error) => void;
    execute.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    show(true);
    fireEvent.click(await screen.findByRole("button", { name: /科研/ }));
    fireEvent.click(screen.getByRole("button", { name: "重命名" }));
    const dialog = screen.getByRole("dialog", { name: "重命名单词本" });
    expect(dialog).not.toHaveAttribute("data-unsaved");
    fireEvent.change(screen.getByLabelText("单词本名称"), { target: { value: "论文词汇" } });
    expect(dialog).toHaveAttribute("data-unsaved", "true");
    fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
    await waitFor(() => expect(execute).toHaveBeenCalledOnce());
    expect(dialog).toHaveAttribute("data-save-pending", "true");
    expect(screen.getByLabelText("单词本名称")).toBeDisabled();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog).toBeInTheDocument();
    await act(async () => fail(new Error("保存失败")));
    expect(await screen.findByRole("alert")).toHaveTextContent("名称未保存。保存失败");
    expect(dialog).not.toHaveAttribute("data-save-pending");
    expect(dialog).toHaveAttribute("data-unsaved", "true");
    expect(screen.getByLabelText("单词本名称")).toBeEnabled();
    expect(screen.getByLabelText("单词本名称")).toHaveValue("论文词汇");
    execute.mockImplementation(async () => { books[0].name = "论文词汇"; return { rowsAffected: 1 }; });
    fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
    await screen.findByRole("heading", { name: "论文词汇" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /返回所有单词本/ }));
    expect(screen.getByRole("button", { name: /论文词汇/ })).toBeInTheDocument();
  });
  it("confirms before discarding a new book name and keeps it on cancel", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      show(true);
      fireEvent.click(await screen.findByRole("button", { name: "新建单词本" }));
      const input = screen.getByLabelText("单词本名称");
      fireEvent.change(input, { target: { value: "论文词汇" } });
      fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
      await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      expect(input).toHaveValue("论文词汇");
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      await waitFor(() => expect(input).not.toBeInTheDocument());
      expect(execute).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });
  it("reports a post-write refresh failure without offering to create the same book twice", async () => {
    execute.mockImplementationOnce(async () => {
      select.mockRejectedValueOnce(new Error("读取失败"));
      return { rowsAffected: 1 };
    });
    show(true);
    fireEvent.click(await screen.findByRole("button", { name: "新建单词本" }));
    fireEvent.change(screen.getByLabelText("单词本名称"), { target: { value: "论文词汇" } });
    fireEvent.click(screen.getByRole("button", { name: "创建单词本" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("已保存，但列表未能刷新");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(execute).toHaveBeenCalledOnce();
  });
  it("requires confirmation to delete a book and keeps its words in the default book", async () => {
    let books = [{ id: "default", name: "默认单词本" }, { id: "research", name: "科研" }];
    const words = [{ term_key: "policy", term: "Policy", definition: "策略", context: "", notes: "", mastered: 0, updated_at: "now", book_id: "research" }];
    select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books") ? [...books] : [...words]);
    execute.mockImplementation(async (sql: string) => {
      if (sql.includes("DELETE FROM vocabulary_books")) { books = books.filter((book) => book.id !== "research"); words[0].book_id = "default"; }
      return { rowsAffected: 1 };
    });
    show(true);
    await screen.findByRole("button", { name: /科研/ });
    expect(screen.queryByText("删除当前单词本")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /科研/ }));
    fireEvent.click(screen.getByText("删除当前单词本"));
    expect(screen.getByRole("dialog", { name: "删除这个单词本？" })).toHaveTextContent("学习状态均保留");
    expect(screen.getByRole("button", { name: "保留单词本" })).toHaveFocus();
    fireEvent.click(screen.getByText("保留单词本"));
    expect(execute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("删除当前单词本"));
    fireEvent.click(screen.getByText("确认删除单词本"));
    await screen.findByText("单词本已删除，其中的单词已保留在默认单词本");
    expect(screen.getByRole("heading", { name: "Policy" })).toBeInTheDocument();
    expect(screen.queryByText("删除当前单词本")).toBeNull();
    expect(startTranslation).not.toHaveBeenCalled();
  });
  it("keeps optional context collapsed and preserves it when collapsed again", async () => {
    const { container } = show();
    await waitFor(() => expect(select).toHaveBeenCalled());
    const details = container.querySelector("details.dictionary-context") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    fireEvent.click(screen.getByText("添加原句"));
    expect(details.open).toBe(true);
    fireEvent.change(screen.getByLabelText("原句（可选）"), { target: { value: "The policy controls a UAV." } });
    fireEvent.click(screen.getByText("添加原句"));
    expect(details.open).toBe(false);
    expect(screen.getByLabelText("原句（可选）")).toHaveValue("The policy controls a UAV.");
    expect(screen.getByText("已填写")).toBeInTheDocument();
  });
  it("looks up on request and collects without another API call", async () => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("## 释义\n策略"), cancel: vi.fn() });
    show();
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "policy" } });
    fireEvent.change(screen.getByLabelText("原句（可选）"), { target: { value: "The policy controls a UAV." } });
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "收藏到单词本" })).toBeEnabled());
    expect(startTranslation).toHaveBeenCalledWith("policy", "zh", expect.any(Function), undefined, "The policy controls a UAV.");
    fireEvent.change(screen.getByLabelText("收藏到哪个单词本"), { target: { value: "research" } });
    fireEvent.click(screen.getByRole("button", { name: "收藏到单词本" }));
    await screen.findByText("已收藏到单词本「科研」");
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO vocabulary("), expect.arrayContaining(["research"]));
    expect(startTranslation).toHaveBeenCalledOnce();
    execute.mockResolvedValue({ rowsAffected: 0 });
    await waitFor(() => expect(screen.getByRole("button", { name: "收藏到单词本" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "收藏到单词本" }));
    await screen.findByText(/已收录此词/);
  });
  it("shows returned phonetics below the word without repeating them in the definition", async () => {
    vi.mocked(startTranslation).mockReturnValue({
      result: Promise.resolve("音标：英 /ˌdeɡrəˈdeɪʃn/ · 美 /ˌdeɡrəˈdeɪʃən/\n\n## 词性与常用释义\n退化；性能下降"),
      cancel: vi.fn(),
    });
    show();
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "degradation" } });
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    expect(await screen.findByLabelText("音标")).toHaveTextContent("英 /ˌdeɡrəˈdeɪʃn/ · 美 /ˌdeɡrəˈdeɪʃən/");
    expect(screen.getAllByText(/ˌdeɡrəˈdeɪʃ/)).toHaveLength(1);
    expect(screen.getByText("退化；性能下降")).toBeInTheDocument();
  });
  it("ignores old output after changing the word", async () => {
    let finish!: (s: string) => void;
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.mocked(startTranslation).mockReturnValue({ result: new Promise((resolve) => { finish = resolve; }), cancel });
    show();
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "old" } });
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    await waitFor(() => expect(startTranslation).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "new" } });
    await act(async () => finish("旧释义"));
    expect(screen.queryByText("旧释义")).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("loads saved words, filters and edits locally", async () => {
    select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books") ? [{ id: "default", name: "默认单词本" }] : [{ term_key: "policy", term: "Policy", definition: "策略", context: "", notes: "", mastered: 0, updated_at: "now" }]);
    show(true);
    fireEvent.click(await screen.findByRole("button", { name: /默认单词本/ }));
    await screen.findByRole("heading", { name: "Policy" });
    fireEvent.change(screen.getByLabelText("学习状态"), { target: { value: "mastered" } });
    expect(screen.queryByRole("heading", { name: "Policy" })).toBeNull();
    fireEvent.change(screen.getByLabelText("学习状态"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("编辑备注"), { target: { value: "控制策略" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => expect(execute).toHaveBeenCalledWith(expect.stringContaining("UPDATE vocabulary"), expect.arrayContaining(["控制策略"])));
    expect(startTranslation).not.toHaveBeenCalled();
  });
  it("keeps the close guard locked during word saves and restores the draft on failure", async () => {
    let fail!: (error: Error) => void;
    execute.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books")
      ? [{ id: "default", name: "默认单词本" }]
      : [{ term_key: "policy", term: "Policy", definition: "策略", context: "", notes: "", mastered: 0, updated_at: "now" }]);
    show(true);
    fireEvent.click(await screen.findByRole("button", { name: /默认单词本/ }));
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    const input = screen.getByLabelText("编辑备注");
    fireEvent.change(input, { target: { value: "控制策略" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => expect(execute).toHaveBeenCalledOnce());
    expect(input).toBeDisabled();
    expect(input.closest('[data-save-pending="true"]')).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("保存中…");
    await act(async () => fail(new Error("写入失败")));
    expect(input.closest('[data-save-pending="true"]')).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("尚未保存");
    expect(input.closest('[data-unsaved="true"]')).not.toBeNull();
    expect(input).toBeEnabled();
    expect(input).toHaveValue("控制策略");
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => expect(input).not.toBeInTheDocument());
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it("closes expanded definitions on entering self-test and lets the keyboard reveal a word", async () => {
    select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books")
      ? [{ id: "default", name: "默认单词本" }]
      : [{ term_key: "anchor", term: "anchor", definition: "锚", context: "", notes: "", mastered: 0, updated_at: "now" }]);
    show(true);
    fireEvent.click(await screen.findByRole("button", { name: /默认单词本/ }));
    fireEvent.click(screen.getByRole("button", { name: "展开全部" }));
    expect(screen.getByText("查看释义与语境").closest("details")).toHaveAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: "遮住自测" }));
    expect(screen.getByText("查看释义与语境").closest("details")).not.toHaveAttribute("open");
    const reveal = screen.getByRole("button", { name: "查看释义" });
    fireEvent.click(reveal);
    expect(reveal).toHaveTextContent("锚");
    expect(startTranslation).not.toHaveBeenCalled();
  });
  it("creates a notebook, filters words by notebook and moves a word", async () => {
    const books = [{ id: "default", name: "默认单词本" }, { id: "research", name: "科研" }];
    const words = [{ term_key: "policy", term: "Policy", definition: "策略", context: "", notes: "", mastered: 0, updated_at: "now", book_id: "default" }];
    select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books") ? [...books] : [...words]);
    execute.mockImplementation(async (sql: string, args: string[]) => {
      if (sql.includes("INSERT INTO vocabulary_books")) books.push({ id: args[0], name: args[1] });
      if (sql.includes("UPDATE vocabulary SET book_id=$1, updated_at=$2 WHERE term_key=$3 AND book_id=$4") && words[0].book_id === args[3]) words[0].book_id = args[0];
      return { rowsAffected: 1 };
    });
    show(true);
    await screen.findByRole("button", { name: /科研/ });
    fireEvent.click(screen.getByRole("button", { name: /科研/ }));
    expect(screen.queryByRole("heading", { name: "Policy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /返回所有单词本/ }));
    fireEvent.click(screen.getByRole("button", { name: /查看全部单词/ }));
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("所属单词本"), { target: { value: "research" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => expect(words[0].book_id).toBe("research"));
    fireEvent.click(screen.getByRole("button", { name: /返回所有单词本/ }));
    fireEvent.click(screen.getByRole("button", { name: /新建单词本/ }));
    fireEvent.change(screen.getByLabelText("单词本名称"), { target: { value: "雅思" } });
    fireEvent.click(screen.getByRole("button", { name: "创建单词本" }));
    await screen.findByRole("button", { name: /雅思/ });
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("supports switching between fast dictionary engine and AI dictionary", async () => {
    vi.mocked(startTranslation).mockReturnValue({
      result: Promise.resolve("音标：/ˈeɪliə/\n\n## 词性与常用释义\n- 其他（拉丁语 inter alia）"),
      cancel: vi.fn(),
    });
    show();
    fireEvent.change(screen.getByLabelText("查词引擎"), { target: { value: "fast" } });
    expect(screen.getByText("无需 API Key")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "alia" } });
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    await waitFor(() =>
      expect(startTranslation).toHaveBeenCalledWith("alia", "zh", expect.any(Function), undefined, "", "fast"),
    );
    expect(await screen.findByText(/其他（拉丁语 inter alia）/)).toBeInTheDocument();
  });

  it("cancels an outstanding lookup on engine change and waits for a new request", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let finish!: (value: string) => void;
    vi.mocked(startTranslation).mockReturnValue({ result: new Promise(resolve => { finish = resolve; }), cancel });
    show();
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "retention" } });
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    await waitFor(() => expect(startTranslation).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText("查词引擎"), { target: { value: "fast" } });
    await act(async () => finish("旧解释"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(startTranslation).toHaveBeenCalledOnce();
    expect(screen.queryByText("旧解释")).toBeNull();
    expect(screen.getByLabelText("单词、短语或缩写")).toHaveValue("retention");
  });

  it("clears recent terms and cached sentences without removing saved words", async () => {
    const storage = mockStorage();
    try {
      vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("示例释义"), cancel: vi.fn() });
      show();
      fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "toy" } });
      fireEvent.change(screen.getByLabelText("原句（可选）"), { target: { value: "a toy example" } });
      fireEvent.click(screen.getByRole("button", { name: "查词" }));
      await screen.findByText("示例释义");
      expect([...storage.values()].join("")).toContain("a toy example");
      fireEvent.click(screen.getByRole("button", { name: "清空历史与缓存" }));
      expect(storage.size).toBe(0);
      expect(execute).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "查词" }));
      await screen.findByText("示例释义");
      expect(startTranslation).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("retries with AI bypassing saved cache when fast re-lookup fails on a saved word", async () => {
    select.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM vocabulary_books")) return [{ id: "default", name: "默认单词本" }];
      if (sql.includes("FROM vocabulary")) {
        return [{
          term_key: "latent",
          term: "latent",
          definition: "## 词性与常用释义\n- 潜在的",
          context: "",
          notes: "",
          book_id: "default",
          mastered: 0,
          updated_at: "2026-01-01T00:00:00Z",
        }];
      }
      return [];
    });
    vi.mocked(startTranslation)
      .mockImplementationOnce(() => ({
        result: Promise.reject("极速词典未返回有效释义，可切换至 AI 精译"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }))
      .mockImplementationOnce(() => ({
        result: Promise.resolve("## 词性与常用释义\n- AI 精译释义：潜藏的"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }));

    show();
    fireEvent.change(screen.getByLabelText("查词引擎"), { target: { value: "fast" } });
    fireEvent.change(screen.getByLabelText("单词、短语或缩写"), { target: { value: "latent" } });
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    expect(await screen.findByText("潜在的")).toBeInTheDocument();
    expect(startTranslation).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "重查" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("极速词典未返回有效释义");
    expect(startTranslation).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "改用 AI 精译" }));
    await waitFor(() =>
      expect(startTranslation).toHaveBeenLastCalledWith("latent", "zh", expect.any(Function), undefined, ""),
    );
    expect(await screen.findByText("AI 精译释义：潜藏的")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
