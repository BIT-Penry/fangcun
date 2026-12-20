import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initializeDatabase } from "../../shared/db/database";
import { allowDraftNavigation, hasDraft } from "../../app/useDraftGuard";
import { DictionaryPage } from "./DictionaryPage";
import { cacheDictionaryResult, dictionaryCacheKey } from "./dictionaryShared";
import { startTranslation } from "./translationService";

vi.mock("../../shared/db/database", () => ({ initializeDatabase: vi.fn() }));
vi.mock("../../shared/aiService", () => ({ getAiServiceConfig: async () => ({ configured: true }) }));
vi.mock("./translationService", () => ({ startTranslation: vi.fn() }));

const saved = {
  term_key: "trajectory", term: "trajectory", definition: "运动路径（按论文语境修订）",
  context: "The trajectory is smooth.", notes: "用于轨迹规划章节", book_id: "research", mastered: 1, updated_at: "2026-02",
};
const another = { ...saved, term: "policy", term_key: "policy", definition: "策略", notes: "", updated_at: "2026-01" };
const execute = vi.fn();
const select = vi.fn();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const dialog = () => within(screen.getByRole("dialog"));

beforeEach(() => {
  vi.resetAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  select.mockImplementation(async (sql: string) => sql.includes("FROM vocabulary_books")
    ? [{ id: "research", name: "论文术语" }] : [{ ...saved }, { ...another }]);
  execute.mockResolvedValue({ rowsAffected: 1 });
  vi.mocked(initializeDatabase).mockResolvedValue({ execute, select });
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function lookup(embedded = false) {
  render(<MemoryRouter><DictionaryPage embedded={embedded} initialTerm={saved.term} /></MemoryRouter>);
  click("查词");
  await screen.findByText(saved.definition);
}

async function notebook() {
  render(<MemoryRouter initialEntries={["/tools/vocabulary"]}><Routes>
    <Route path="/tools/vocabulary" element={<DictionaryPage notebook />} />
    <Route path="/tools/dictionary" element={<p>已切换到查词页</p>} />
  </Routes></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /论文术语/ }));
}

function editFirst() {
  fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[0]);
  change("编辑释义", "尚未提交的修改");
}

describe("saved word protection", () => {
  it.each(["ai", "fast"] as const)("prefers the notebook to the %s cache even during initial load", async (engine) => {
    cacheDictionaryResult(dictionaryCacheKey(saved.term, "", engine), "旧缓存");
    render(<MemoryRouter><DictionaryPage initialTerm={saved.term} initialEngine={engine} /></MemoryRouter>);
    click("查词");
    expect(await screen.findByText(saved.definition)).toBeVisible();
    expect(screen.getByText("我的释义")).toBeVisible();
    expect(screen.getByText(saved.context)).toBeVisible();
    expect(screen.getByLabelText("快速备注")).toHaveValue(saved.notes);
    expect(screen.queryByText("旧缓存")).toBeNull();
    click("对比释义");
    expect(dialog().getByText("旧缓存")).toBeVisible();
    expect(dialog().getByText(saved.definition)).toBeVisible();
    expect(dialog().queryByRole("button", { name: /确认更新/ })).toBeNull();
    click("保留我的释义");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(execute).not.toHaveBeenCalled();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("allows only a fresh online comparison to replace the definition after confirmation", async () => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("在线结果"), cancel: vi.fn() });
    await lookup();
    click("重查");
    expect(await screen.findByText("在线结果")).toBeVisible();
    expect(screen.getByText("在线释义")).toBeVisible();
    click("对比释义");
    expect(dialog().getByText(saved.definition)).toBeVisible();
    expect(dialog().getByText("在线结果")).toBeVisible();
    expect(execute).not.toHaveBeenCalled();
    select.mockResolvedValueOnce([{ ...saved, definition: "在线结果" }]);
    click("确认更新释义");
    await screen.findByText("已更新单词本中的释义");
    expect(startTranslation).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("UPDATE vocabulary SET definition"),
      ["在线结果", expect.any(String), saved.term_key, saved.definition]);
    expect(screen.getByText(saved.context)).toBeVisible();
    expect(screen.getByLabelText("快速备注")).toHaveValue(saved.notes);
    expect(screen.queryByRole("button", { name: "对比释义" })).toBeNull();
  });

  it("shows a sentence-specific cached result without offering to overwrite the notebook", async () => {
    cacheDictionaryResult(dictionaryCacheKey(saved.term, saved.context, "ai"), "原句释义");
    render(<MemoryRouter><DictionaryPage embedded initialTerm={saved.term} initialContext={saved.context} /></MemoryRouter>);
    click("查词");
    expect(await screen.findByText("原句释义")).toBeVisible();
    expect(screen.getByText("本机缓存")).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "对比释义" }));
    expect(dialog().queryByRole("button", { name: /确认更新/ })).toBeNull();
    click("保留我的释义");
    expect(screen.getByText(saved.definition)).toBeVisible();
    expect(execute).not.toHaveBeenCalled();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("restores the notebook if an online refresh fails after partial output", async () => {
    vi.mocked(startTranslation).mockImplementation((_term, _target, delta) => {
      delta("未完成");
      return { result: Promise.reject(new Error("网络已断开")), cancel: vi.fn() };
    });
    await lookup();
    click("重查");
    expect(await screen.findByRole("alert")).toHaveTextContent("网络已断开");
    expect(screen.getByText(saved.definition)).toBeVisible();
    expect(screen.getByText("我的释义")).toBeVisible();
    expect(screen.queryByText("未完成")).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });

  it("autosaves a note without rewriting the definition or learning status", async () => {
    await lookup();
    select.mockResolvedValueOnce([{ ...saved, notes: "修订后笔记" }]);
    change("快速备注", "修订后笔记");
    fireEvent.blur(screen.getByLabelText("快速备注"));
    await screen.findByText("备注已保存");
    expect(execute).toHaveBeenCalledExactlyOnceWith("UPDATE vocabulary SET notes=$1, updated_at=$2 WHERE term_key=$3 AND notes=$4",
      ["修订后笔记", expect.any(String), saved.term_key, saved.notes]);
    expect(screen.getByText(saved.definition)).toBeVisible();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("keeps a failed note in place when navigation follows blur and retries without changing the entry", async () => {
    await lookup();
    let fail!: () => void;
    execute.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => reject(new Error("模拟存储故障")); }));
    change("快速备注", "长笔记要留下");
    expect(hasDraft()).toBe(true);
    const field = screen.getByLabelText("快速备注");
    fireEvent.blur(field);
    expect(document.querySelector('[data-unsaved="true"][data-autosave="true"]')).not.toBeNull();
    const leaving = allowDraftNavigation();
    await act(async () => { fail(); expect(await leaving).toBe(false); });
    expect(await screen.findByRole("alert")).toHaveTextContent("备注未保存");
    expect(screen.getByLabelText("快速备注")).toHaveValue("长笔记要留下");
    expect(hasDraft()).toBe(true);
    expect(execute).toHaveBeenCalledOnce();
    click("重试保存");
    await screen.findByText("备注已保存");
    expect(execute).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("快速备注")).toHaveValue("长笔记要留下");
    expect(hasDraft()).toBe(false);
  });

  it("serializes note writes without replacing newer edits or starting a second write on the same blur", async () => {
    await lookup();
    let resolve!: (outcome: { rowsAffected: number }) => void;
    execute.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    change("快速备注", "中间版本");
    const field = screen.getByLabelText("快速备注");
    fireEvent.blur(field);
    expect(field).toBeEnabled();
    change("快速备注", "最终版本");
    fireEvent.blur(field);
    expect(execute).toHaveBeenCalledOnce();
    await act(async () => resolve({ rowsAffected: 1 }));
    expect(execute.mock.calls.map(([, values]) => values[0])).toEqual(["中间版本", "最终版本"]);
    expect(execute.mock.calls.map(([, values]) => values[3])).toEqual([saved.notes, "中间版本"]);
    expect(screen.getByLabelText("快速备注")).toHaveValue("最终版本");
    expect(hasDraft()).toBe(false);
  });

  it("merges disjoint edits even if the list refreshes during an open edit", async () => {
    await lookup();
    click("编辑词条");
    change("编辑释义", "校对后的释义");
    const changed = { ...saved, notes: "另一窗口的笔记", mastered: 0 };
    select.mockResolvedValueOnce([changed]);
    await act(async () => { window.dispatchEvent(new Event("fangcun:vocabulary-changed")); });
    expect(screen.getByLabelText("编辑备注")).toHaveValue(saved.notes);
    select.mockResolvedValueOnce([{ ...changed, definition: "校对后的释义" }]);
    click("保存修改");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(execute).toHaveBeenCalledExactlyOnceWith("UPDATE vocabulary SET definition=$1, updated_at=$2 WHERE term_key=$3 AND definition=$4",
      ["校对后的释义", expect.any(String), saved.term_key, saved.definition]);
    expect(screen.getByLabelText("快速备注")).toHaveValue(changed.notes);
    expect(hasDraft()).toBe(false);
  });

  it("keeps all edited fields on conflict and compares against the reviewed version on retry", async () => {
    await lookup();
    click("编辑词条");
    change("编辑原句", "A new sentence.");
    change("编辑备注", "我的新笔记");
    execute.mockResolvedValueOnce({ rowsAffected: 0 });
    const latest = { ...saved, notes: "其他窗口", definition: "并行更新的释义" };
    select.mockResolvedValueOnce([latest]);
    click("保存修改");
    expect(await screen.findByRole("alert")).toHaveTextContent("同一项已有新内容");
    expect(dialog().getByText(/最新备注/)).toHaveTextContent(latest.notes);
    expect(hasDraft()).toBe(true);
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      "UPDATE vocabulary SET context=$1, notes=$2, updated_at=$3 WHERE term_key=$4 AND context=$5 AND notes=$6",
      ["A new sentence.", "我的新笔记", expect.any(String), saved.term_key, saved.context, saved.notes]);
    click("保留草稿继续编辑");
    expect(screen.getByLabelText("编辑原句")).toHaveValue("A new sentence.");
    expect(screen.getByLabelText("编辑备注")).toHaveValue("我的新笔记");
    expect(screen.getByLabelText("编辑释义")).toHaveValue(latest.definition);
    expect(execute).toHaveBeenCalledOnce();
    change("编辑备注", "合并后");
    select.mockResolvedValueOnce([{ ...latest, notes: "合并后", context: "A new sentence." }]);
    click("保存修改");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(execute.mock.calls[1][1]).toEqual(["A new sentence.", "合并后", expect.any(String), saved.term_key, saved.context, latest.notes]);
    expect(screen.getByText(latest.definition)).toBeVisible();
    expect(hasDraft()).toBe(false);
  });

  it.each(["查词", "单词本"])("keeps a removed word editable and recoverable in %s", async (view) => {
    if (view === "单词本") { await notebook(); editFirst(); }
    else { await lookup(); click("编辑词条"); }
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    change("编辑备注", "不要丢失");
    execute.mockResolvedValueOnce({ rowsAffected: 0 });
    select.mockResolvedValueOnce([]);
    click("保存修改");
    expect(await screen.findByRole("alert")).toHaveTextContent("词条已移出");
    expect(screen.getByLabelText("编辑备注")).toHaveValue("不要丢失");
    click("复制草稿");
    expect(await screen.findByText("已复制")).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("不要丢失"));
    expect(hasDraft()).toBe(true);
    click("取消编辑");
    click("继续编辑");
    expect(screen.getByLabelText("编辑备注")).toHaveValue("不要丢失");
    expect(execute).toHaveBeenCalledOnce();
  });

  it("keeps quick-note conflicts out of background retries until the user reviews the new note", async () => {
    await lookup();
    const input = screen.getByLabelText("快速备注");
    change("快速备注", "尚未提交");
    execute.mockResolvedValueOnce({ rowsAffected: 0 });
    select.mockResolvedValueOnce([{ ...saved, notes: "另一个窗口" }]);
    fireEvent.blur(input);
    expect(await screen.findByRole("alert")).toHaveTextContent("已有新备注");
    expect(screen.getByText(/最新备注/)).toHaveTextContent("另一个窗口");
    expect(await allowDraftNavigation()).toBe(false);
    click("重查");
    expect(startTranslation).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
    expect(input).toHaveValue("尚未提交");
    click("保留草稿继续编辑");
    expect(input).toHaveFocus();
    change("快速备注", "合并笔记");
    fireEvent.blur(input);
    await screen.findByText("备注已保存");
    expect(execute).toHaveBeenLastCalledWith("UPDATE vocabulary SET notes=$1, updated_at=$2 WHERE term_key=$3 AND notes=$4",
      ["合并笔记", expect.any(String), saved.term_key, "另一个窗口"]);
    expect(hasDraft()).toBe(false);
  });

  it("keeps the quick note and offers a copy when its word has been removed", async () => {
    await lookup(true);
    change("快速备注", "保留我的笔记");
    execute.mockResolvedValueOnce({ rowsAffected: 0 });
    select.mockResolvedValueOnce([]);
    fireEvent.blur(screen.getByLabelText("快速备注"));
    expect(await screen.findByRole("alert")).toHaveTextContent("词条已移出");
    expect(screen.getByLabelText("快速备注")).toHaveValue("保留我的笔记");
    expect(button("复制草稿")).toBeEnabled();
    expect(hasDraft()).toBe(true);
    expect(screen.queryByText("备注已保存")).toBeNull();
    expect(execute).toHaveBeenCalledOnce();
  });

  it("writes only learning status and preserves a parallel note", async () => {
    await notebook();
    select.mockResolvedValueOnce([{ ...saved, mastered: 0, notes: "已保存的新备注" }]);
    const row = screen.getByRole("heading", { name: saved.term }).closest("article")!;
    fireEvent.click(within(row).getByRole("button", { name: "已掌握 · 改为待复习" }));
    await screen.findByRole("button", { name: "标记已掌握" });
    expect(execute).toHaveBeenCalledExactlyOnceWith("UPDATE vocabulary SET mastered=$1, updated_at=$2 WHERE term_key=$3 AND mastered=$4",
      [0, expect.any(String), saved.term_key, 1]);
    expect(screen.getByText("备注：已保存的新备注")).toBeInTheDocument();
  });

  it("shows the current definition instead of overwriting it after an online recheck", async () => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("在线结果"), cancel: vi.fn() });
    await lookup();
    click("重查");
    await screen.findByText("在线结果");
    click("对比释义");
    execute.mockResolvedValueOnce({ rowsAffected: 0 });
    select.mockResolvedValueOnce([{ ...saved, definition: "其他窗口改过的释义" }]);
    click("确认更新释义");
    expect(await screen.findByRole("alert")).toHaveTextContent("请重新对比");
    expect(dialog().getByText("其他窗口改过的释义")).toBeVisible();
    click("保留我的释义");
    expect(screen.getByText("其他窗口改过的释义")).toBeVisible();
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each(["查词", "阅读侧栏", "单词本"])("requires confirmation in %s before deleting the whole record", async (page) => {
    if (page === "单词本") await notebook();
    else await lookup(page === "阅读侧栏");
    const remove = () => fireEvent.click(screen.getAllByRole("button", { name: /移出单词本/ })[0]);
    remove();
    expect(screen.getByRole("dialog")).toHaveTextContent("释义、原句、笔记与学习状态会一起删除");
    expect(screen.getByRole("dialog")).toHaveTextContent(saved.notes);
    expect(button("保留")).toHaveFocus();
    click("保留");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(execute).not.toHaveBeenCalled();
    remove();
    expect(execute).not.toHaveBeenCalled();
    select.mockResolvedValueOnce([{ ...another }]);
    click("确认移出");
    expect(await screen.findByText("已将「trajectory」移出单词本")).toBeVisible();
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      "DELETE FROM vocabulary WHERE term_key=$1 AND updated_at=$2 AND definition=$3 AND context=$4 AND notes=$5 AND mastered=$6 AND book_id=$7",
      [saved.term_key, saved.updated_at, saved.definition, saved.context, saved.notes, saved.mastered, saved.book_id]);
    expect(screen.queryByText(saved.definition)).toBeNull();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("keeps the first word intact on cancel, then saves it before editing another one", async () => {
    await notebook();
    editFirst();
    click("编辑");
    click("继续编辑");
    expect(screen.getByLabelText("编辑释义")).toHaveValue("尚未提交的修改");
    expect(execute).not.toHaveBeenCalled();
    click("编辑");
    click("保存后离开");
    await waitFor(() => expect(screen.getByLabelText("编辑释义")).toHaveValue(another.definition));
    expect(execute).toHaveBeenCalledExactlyOnceWith("UPDATE vocabulary SET definition=$1, updated_at=$2 WHERE term_key=$3 AND definition=$4",
      ["尚未提交的修改", expect.any(String), saved.term_key, saved.definition]);
    expect(document.querySelector("[data-unsaved=true]")).toBeNull();
  });

  it("keeps edits on a failed save and lets users explicitly discard on navigation", async () => {
    await notebook();
    editFirst();
    execute.mockRejectedValueOnce(new Error("未能保存"));
    click(/返回所有单词本/);
    click("保存后离开");
    await screen.findByText(/保存失败，内容仍在/);
    click("继续编辑");
    expect(screen.getByLabelText("编辑释义")).toHaveValue("尚未提交的修改");
    fireEvent.click(screen.getByRole("link", { name: "查词" }));
    expect(screen.queryByText("已切换到查词页")).toBeNull();
    click("放弃更改");
    expect(await screen.findByText("已切换到查词页")).toBeVisible();
    expect(execute).toHaveBeenCalledOnce();
  });

  it("edits a saved word from lookup and keeps the draft when cancelling dismissal", async () => {
    await lookup();
    click("编辑词条");
    change("编辑备注", "新笔记");
    click("取消编辑");
    click("继续编辑");
    expect(screen.getByLabelText("编辑备注")).toHaveValue("新笔记");
    expect(execute).not.toHaveBeenCalled();
    select.mockResolvedValueOnce([{ ...saved, notes: "新笔记" }]);
    click("保存修改");
    await waitFor(() => expect(screen.getByLabelText("快速备注")).toHaveValue("新笔记"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(startTranslation).not.toHaveBeenCalled();
  });
});
