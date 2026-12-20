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
    expect(execute).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("SET notes="),
      ["修订后笔记", expect.any(String), saved.term_key]);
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
    expect(screen.getByLabelText("快速备注")).toHaveValue("最终版本");
    expect(hasDraft()).toBe(false);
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
    expect(execute).toHaveBeenCalledExactlyOnceWith("DELETE FROM vocabulary WHERE term_key=$1", [saved.term_key]);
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
    expect(execute).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("UPDATE vocabulary"),
      expect.arrayContaining(["尚未提交的修改", saved.term_key, saved.notes, saved.context]));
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
