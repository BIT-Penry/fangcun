import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TranslationPage } from "./TranslationPage";
import { getAiServiceConfig } from "../../shared/aiService";
import {
  getShortcutStatus, getTranslationSelection, requestAccessibility, setShortcutEnabled, startTranslation,
  getTranslationBackground, saveTranslationBackground,
  getSelectionBarPreferences, setSelectionBarPreferences,
} from "./translationService";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../../shared/db/database", () => ({ initializeDatabase: async () => ({ select: async () => [], execute: vi.fn() }) }));
vi.mock("../../shared/aiService", () => ({ getAiServiceConfig: vi.fn() }));
vi.mock("./translationService", () => ({
  getShortcutStatus: vi.fn(), getTranslationSelection: vi.fn(), setShortcutEnabled: vi.fn(),
  startTranslation: vi.fn(), openTranslationPopup: vi.fn(), requestAccessibility: vi.fn(),
  getTranslationBackground: vi.fn(), saveTranslationBackground: vi.fn(),
  getSelectionBarPreferences: vi.fn(), setSelectionBarPreferences: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ close: vi.fn(), setAlwaysOnTop: vi.fn() }) }));

function renderPage(popup = false) { return render(<MemoryRouter><TranslationPage popup={popup} /></MemoryRouter>); }

beforeEach(() => {
  vi.resetAllMocks();
  try { window.localStorage.clear(); } catch { /* ignore */ }
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.mocked(getTranslationBackground).mockResolvedValue("无人机、机器人与 VLA 论文阅读");
  vi.mocked(saveTranslationBackground).mockResolvedValue(undefined);
  vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, provider: "deepseek", displayName: "DeepSeek", baseUrl: "https://example.com", model: "test-model" });
  vi.mocked(getShortcutStatus).mockResolvedValue({ supported: true, enabled: false, accessibilityGranted: false });
  vi.mocked(getSelectionBarPreferences).mockResolvedValue({ enabled: false, triggerMode: "pill", unwrapPdf: true });
  vi.mocked(setSelectionBarPreferences).mockImplementation(async (prefs) => prefs);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(invoke).mockResolvedValue(undefined);
  vi.mocked(getTranslationSelection).mockResolvedValue({ id: 1, text: "", message: "未读取到选中文字，请手动粘贴" });
});

it("does not send a Chinese title as a chat request when Chinese is selected", async () => {
  renderPage();
  await screen.findByText("DeepSeek · test-model");
  fireEvent.change(screen.getByLabelText("原文"), { target: { value: "本科毕业设计" } });
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(startTranslation).not.toHaveBeenCalled();
  expect(screen.getByLabelText("翻译结果")).toHaveTextContent("本科毕业设计");
  fireEvent.click(screen.getByRole("button", { name: "切换为 English" }));
  expect(screen.getByLabelText("译文")).toHaveValue("en");
});

describe("TranslationPage", () => {
  it.each([false, true])("ignores composing and repeated translation shortcuts in the source (popup=%s)", async (popup) => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("翻译结果示例"), cancel: vi.fn() });
    renderPage(popup);
    await screen.findByText("DeepSeek · test-model");
    const field = screen.getByLabelText("原文");
    field.focus();
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      vi.mocked(startTranslation).mockClear();
      const chord = { ...modifier, key: "Enter", code: "Enter" };
      fireEvent.change(field, { target: { value: "unfinished pinyin" } });
      expect(fireEvent.keyDown(field, { ...chord, isComposing: true })).toBe(true);
      expect(fireEvent.keyDown(field, { ...chord, keyCode: 229 })).toBe(true);
      fireEvent.compositionStart(field);
      expect(fireEvent.keyDown(field, chord)).toBe(true);
      fireEvent.compositionEnd(field);
      fireEvent.keyDown(field, { ...chord, repeat: true });
      expect(startTranslation).not.toHaveBeenCalled();
      expect(field).toHaveValue("unfinished pinyin");
      expect(document.querySelector("[data-unsaved=true]")).not.toBeNull();
      fireEvent.change(field, { target: { value: "confirmed text" } });
      await act(async () => { expect(fireEvent.keyDown(field, chord)).toBe(false); });
      fireEvent.keyDown(field, { ...chord, repeat: true });
      expect(startTranslation).toHaveBeenCalledOnce();
      expect(startTranslation).toHaveBeenCalledWith("confirmed text", "zh", expect.any(Function));
      expect(field).toHaveFocus();
    }
  });

  it.each([false, true])("returns to the draft on continue or cancel without sending it (popup=%s)", async (popup) => {
    renderPage(popup);
    await screen.findByText("DeepSeek · test-model");
    const field = screen.getByLabelText("原文") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "draft text" } });
    const close = popup ? screen.getByRole("button", { name: "关闭翻译" }) : screen.getByRole("link", { name: /返回工具箱/ });
    for (const cancel of [false, true]) {
      field.focus();
      field.setSelectionRange(4, 4);
      close.focus();
      fireEvent.click(close);
      const keep = await screen.findByRole("button", { name: "继续编辑" });
      keep.focus();
      if (cancel) fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
      else fireEvent.click(keep);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(field).toHaveFocus();
      expect(field.selectionStart).toBe(4);
      expect(field).toHaveValue("draft text");
      expect(startTranslation).not.toHaveBeenCalled();
    }
  });

  it.each([false, true])("keeps the original when replacing or clearing is declined (popup=%s)", async (popup) => {
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("navigator", { platform: "MacIntel", clipboard: { readText: async () => "replacement" } });
    try {
      renderPage(popup);
      await screen.findByText("DeepSeek · test-model");
      const field = screen.getByLabelText("原文");
      fireEvent.change(field, { target: { value: "original draft" } });
      const paste = screen.getByRole("button", { name: "粘贴" });
      await act(async () => { fireEvent.click(paste); });
      expect(ask).toHaveBeenCalledOnce();
      expect(field).toHaveValue("original draft");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "一键清空" })); });
      expect(ask).toHaveBeenCalledTimes(2);
      expect(field).toHaveValue("original draft");
      expect(document.querySelector("[data-unsaved=true]")).not.toBeNull();
      fireEvent.click(paste);
      await screen.findByDisplayValue("replacement");
      expect(ask).toHaveBeenCalledTimes(3);
      expect(startTranslation).not.toHaveBeenCalled();
    } finally { ask.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("replaces only selected text on confirmed paste", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal("navigator", { platform: "Win32", clipboard: { readText: async () => "new" } });
    try {
      renderPage();
      await screen.findByText("DeepSeek · test-model");
      const field = screen.getByLabelText("原文") as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "a previous draft" } });
      field.setSelectionRange(2, 10);
      fireEvent.click(screen.getByRole("button", { name: "粘贴" }));
      await screen.findByDisplayValue("a new draft");
      expect(ask).toHaveBeenCalledWith(expect.stringContaining("选中的文字"));
      expect(startTranslation).not.toHaveBeenCalled();
    } finally { ask.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("ignores confirmation of a paste after further editing", async () => {
    let accept!: (value: boolean) => void;
    const ask = vi.spyOn(window, "confirm").mockImplementation(() =>
      new Promise<boolean>((done) => { accept = done; }) as unknown as boolean);
    vi.stubGlobal("navigator", { platform: "MacIntel", clipboard: { readText: async () => "replacement" } });
    try {
      renderPage();
      await screen.findByText("DeepSeek · test-model");
      const field = screen.getByLabelText("原文");
      fireEvent.change(field, { target: { value: "first draft" } });
      fireEvent.click(screen.getByRole("button", { name: "粘贴" }));
      await waitFor(() => expect(ask).toHaveBeenCalledOnce());
      fireEvent.change(field, { target: { value: "newer draft" } });
      await act(async () => accept(true));
      expect(field).toHaveValue("newer draft");
      expect(startTranslation).not.toHaveBeenCalled();
    } finally { ask.mockRestore(); vi.unstubAllGlobals(); }
  });

  it.each([false, true])("restores unsent text after screenshot translation, including mixed clipboard data (popup=%s)", async (popup) => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("截图译文"), cancel: vi.fn() });
    renderPage(popup);
    await screen.findByText("DeepSeek · test-model");
    const field = screen.getByLabelText("原文") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "private draft" } });
    field.setSelectionRange(2, 6);
    const file = new File(["image"], "test.png", { type: "image/png" });
    if (popup) {
      fireEvent.paste(field, { clipboardData: {
        items: [{ type: "text/plain" }, { type: "image/png", getAsFile: () => file }],
        getData: () => "should not be sent with screenshot",
      } });
    } else {
      fireEvent.change(screen.getByLabelText("上传翻译截图"), { target: { files: [file] } });
    }
    await screen.findByAltText("待翻译截图");
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("截图译文");
    expect(startTranslation).toHaveBeenCalledWith("", "zh", expect.any(Function), expect.stringMatching(/^data:image\/png;base64,/));
    expect(document.querySelector("[data-unsaved=true]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "移除截图，改用文本" }));
    expect(screen.getByLabelText("原文")).toHaveValue("private draft");
    expect(screen.getByLabelText("原文")).toHaveFocus();
    expect(screen.getByLabelText("原文")).toMatchObject({ selectionStart: 2, selectionEnd: 6 });
    expect(screen.queryByText("截图译文")).toBeNull();
    expect(document.querySelector("[data-unsaved=true]")).not.toBeNull();
    expect(startTranslation).toHaveBeenCalledOnce();
  });

  it("keeps the text behind a screenshot when clearing or swapping is declined", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("截图译文"), cancel: vi.fn() });
      renderPage();
      await screen.findByText("DeepSeek · test-model");
      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "draft" } });
      fireEvent.change(screen.getByLabelText("上传翻译截图"), {
        target: { files: [new File(["image"], "test.png", { type: "image/png" })] },
      });
      await screen.findByAltText("待翻译截图");
      fireEvent.click(screen.getByRole("button", { name: "翻译" }));
      await screen.findByText("截图译文");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "一键清空" })); });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "填入原文" })); });
      expect(ask).toHaveBeenCalledTimes(2);
      expect(ask).toHaveBeenCalledWith(expect.stringContaining("截图和暂存的原文"));
      fireEvent.click(screen.getByRole("button", { name: "移除截图，改用文本" }));
      expect(screen.getByLabelText("原文")).toHaveValue("draft");
    } finally { ask.mockRestore(); }
  });

  it("keeps newer typing when a clipboard read returns late", async () => {
    let resolve!: (text: string) => void;
    const read = new Promise<string>((done) => { resolve = done; });
    vi.stubGlobal("navigator", { platform: "MacIntel", clipboard: { readText: () => read } });
    try {
      renderPage();
      await screen.findByText("DeepSeek · test-model");
      fireEvent.click(screen.getByRole("button", { name: "粘贴" }));
      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "正在输入的原文" } });
      await act(async () => resolve("迟到的旧剪贴板文本"));
      expect(screen.getByLabelText("原文")).toHaveValue("正在输入的原文");
      expect(screen.queryByText("已从剪贴板粘贴文本")).toBeNull();
      expect(startTranslation).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("accepts only the most recent paste and ignores a superseded read error", async () => {
    let fail!: () => void;
    const readText = vi.fn()
      .mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => reject(new Error("失败")); }))
      .mockResolvedValueOnce("新剪贴板内容");
    vi.stubGlobal("navigator", { platform: "MacIntel", clipboard: { readText } });
    try {
      renderPage();
      await screen.findByText("DeepSeek · test-model");
      const paste = screen.getByRole("button", { name: "粘贴" });
      fireEvent.click(paste);
      fireEvent.click(paste);
      await screen.findByDisplayValue("新剪贴板内容");
      await act(async () => fail());
      expect(screen.queryByText(/无法读取剪贴板/)).toBeNull();
      expect(screen.getByLabelText("原文")).toHaveValue("新剪贴板内容");
      expect(readText).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });

  it("offers opt-in Windows selection and engine switching without macOS permissions", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    try {
      renderPage();
      await screen.findByText("DeepSeek · test-model");
      fireEvent.click(screen.getByRole("button", { name: "划词设置" }));
      expect(screen.getByText("Ctrl+Alt+T")).toBeVisible();
      expect(screen.getByText(/Edge 内置 PDF 和 SumatraPDF/)).toHaveTextContent("剪贴板历史可能保留选区");
      expect(screen.queryByRole("button", { name: "申请辅助功能权限" })).toBeNull();
      expect(screen.getByRole("switch", { name: "启用划词浮条" })).toHaveAttribute("aria-checked", "false");
      expect(screen.getByText("Ctrl+Enter")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "有道极速" }));
      expect(await screen.findByText("无需 API Key")).toBeVisible();
      expect(setSelectionBarPreferences).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, engine: "fast" }));
      fireEvent.click(screen.getByRole("switch", { name: "启用划词浮条" }));
      await waitFor(() => expect(screen.getByRole("switch", { name: "启用划词浮条" })).toHaveAttribute("aria-checked", "true"));
      expect(setSelectionBarPreferences).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true, triggerMode: "pill", engine: "fast" }));
      expect(setShortcutEnabled).not.toHaveBeenCalled();
      expect(startTranslation).not.toHaveBeenCalled();
    } finally {
      platform.mockRestore();
    }
  });

  it("opens the selection settings directly without changing preferences or sending text", async () => {
    render(<MemoryRouter initialEntries={["/tools/translation#selection"]}><TranslationPage /></MemoryRouter>);
    expect(await screen.findByRole("switch", { name: "开启划词快捷键" })).toBeVisible();
    expect(setShortcutEnabled).not.toHaveBeenCalled();
    expect(setSelectionBarPreferences).not.toHaveBeenCalled();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("guards background edits across sidebar and language links and leaves only after a successful save", async () => {
    render(<MemoryRouter initialEntries={["/tools/translation"]}>
      <Link to="/tools">侧栏工具箱</Link>
      <Routes>
        <Route path="/tools/translation" element={<TranslationPage />} />
        <Route path="/tools/dictionary" element={<h1>查词页</h1>} />
      </Routes>
    </MemoryRouter>);
    const field = await screen.findByDisplayValue("无人机、机器人与 VLA 论文阅读");
    fireEvent.change(field, { target: { value: "新背景" } });
    fireEvent.click(screen.getByRole("link", { name: "侧栏工具箱" }));
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(field).toHaveValue("新背景");
    expect(saveTranslationBackground).not.toHaveBeenCalled();
    vi.mocked(saveTranslationBackground).mockRejectedValueOnce(new Error("写入失败"));
    fireEvent.click(screen.getByRole("link", { name: "查词" }));
    fireEvent.click(screen.getByRole("button", { name: "保存后离开" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("保存失败");
    expect(field).toHaveValue("新背景");
    fireEvent.click(screen.getByRole("button", { name: "保存后离开" }));
    expect(await screen.findByText("查词页")).toBeVisible();
    expect(saveTranslationBackground).toHaveBeenLastCalledWith("新背景", "无人机、机器人与 VLA 论文阅读");
  });

  it("previews screenshots without sending, then translates with the configured model", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, provider: "kimi", displayName: "Kimi", model: "test", baseUrl: "https://example.com" });
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("截图译文"), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage();
    await screen.findByText("Kimi · test");
    fireEvent.change(screen.getByLabelText("上传翻译截图"), { target: { files: [new File(["image"], "test.png", { type: "image/png" })] } });
    await screen.findByAltText("待翻译截图");
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("截图译文");
    expect(startTranslation).toHaveBeenCalledWith("", "zh", expect.any(Function), expect.stringMatching(/^data:image\/png;base64,/));
    fireEvent.click(screen.getByRole("button", { name: "一键清空" }));
    expect(screen.queryByAltText("待翻译截图")).toBeNull();
    expect(screen.getByLabelText("翻译结果")).not.toHaveTextContent("截图译文");
    expect(screen.getByLabelText("专业领域与术语偏好")).toHaveValue("无人机、机器人与 VLA 论文阅读");
  });

  it("allows a configured OpenAI-compatible provider to translate a pasted image", async () => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("截图译文"), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage(true);
    await screen.findByText("DeepSeek · test-model");
    fireEvent.paste(screen.getByLabelText("原文"), { clipboardData: { items: [{ type: "image/png", getAsFile: () => new File(["image"], "paste.png", { type: "image/png" }) }] } });
    await screen.findByAltText("待翻译截图");
    expect(screen.getByText("DeepSeek · test-model")).toBeVisible();
    expect(screen.getByText(/截图和翻译背景会发给 DeepSeek/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("截图译文");
    expect(startTranslation).toHaveBeenCalledWith("", "zh", expect.any(Function), expect.stringMatching(/^data:image\/png;base64,/));
  });

  it("clears an active request without allowing its late output to return", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let finish!: (text: string) => void;
    vi.mocked(startTranslation).mockReturnValue({ result: new Promise((resolve) => { finish = resolve; }), cancel });
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "一键清空" })); });
      expect(ask).toHaveBeenCalledOnce();
    } finally { ask.mockRestore(); }
    await act(async () => finish("旧译文"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("原文")).toHaveValue("");
    expect(screen.getByLabelText("翻译结果")).not.toHaveTextContent("旧译文");
  });
  it("copies original LaTeX rather than rendered math text", async () => {
    const source = '状态 $x_t^2$';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve(source), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "state" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("翻译完成");
    fireEvent.click(screen.getByRole("button", { name: "复制源码" }));
    await screen.findByText("已复制");
    expect(writeText).toHaveBeenCalledWith(source);
  });
  it("loads shared background and saves only on explicit request", async () => {
    renderPage(true);
    await waitFor(() => expect(screen.getByLabelText("专业领域与术语偏好")).toHaveValue("无人机、机器人与 VLA 论文阅读"));
    fireEvent.change(screen.getByLabelText("专业领域与术语偏好"), { target: { value: "机械臂控制" } });
    expect(saveTranslationBackground).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "保存背景", hidden: true }));
    await screen.findByText("已保存，下次翻译生效。");
    expect(saveTranslationBackground).toHaveBeenCalledWith("机械臂控制", "无人机、机器人与 VLA 论文阅读");
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("shows what will be sent using the saved background, not the draft", async () => {
    renderPage();
    expect(await screen.findByText(/原文和翻译背景会发给 DeepSeek/)).toBeVisible();
    fireEvent.click(screen.getByText("翻译背景"));
    const field = screen.getByLabelText("专业领域与术语偏好");
    fireEvent.change(field, { target: { value: "" } });
    expect(screen.getByText("未保存")).toBeVisible();
    expect(screen.getByText(/原文和翻译背景会发给 DeepSeek/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "保存背景" }));
    expect(await screen.findByText(/原文会发给 DeepSeek/)).toBeVisible();
    expect(screen.getByText("未设置")).toBeVisible();
    fireEvent.change(field, { target: { value: "保留英文缩写" } });
    expect(screen.getByText(/原文会发给 DeepSeek/)).toBeVisible();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("keeps the current translation attributed to Youdao when delayed preferences select AI", async () => {
    const prefs = { enabled: false, triggerMode: "pill", unwrapPdf: true } as const;
    vi.mocked(getSelectionBarPreferences).mockResolvedValue({ ...prefs, engine: "fast" });
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("模拟译文"), cancel: vi.fn() });
    renderPage();
    await screen.findByText("无需 API Key");
    const input = screen.getByLabelText("原文");
    fireEvent.change(input, { target: { value: "before focus" } });
    let finish!: () => void;
    vi.mocked(getSelectionBarPreferences).mockReturnValueOnce(new Promise(done => { finish = () => done({ ...prefs, engine: "ai" }); }));
    fireEvent.focus(window);
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("模拟译文");
    await act(async () => finish());
    expect(screen.getByText(/本次使用有道.*下次.*原文和翻译背景会发给 DeepSeek/)).toBeVisible();
    expect(startTranslation).toHaveBeenCalledOnce();
    expect(startTranslation).toHaveBeenCalledWith("before focus", "zh", expect.any(Function), undefined, undefined, "fast");
    fireEvent.change(input, { target: { value: "next text" } });
    expect(screen.queryByText(/本次使用有道/)).toBeNull();
    expect(screen.getByText(/原文和翻译背景会发给 DeepSeek/)).toBeVisible();
  });

  it.each([false, true])("retains the active AI service during a profile refresh (popup=%s)", async (popup) => {
    let finish!: (value: string) => void;
    vi.mocked(startTranslation).mockReturnValue({ result: new Promise(done => { finish = done; }), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage(popup);
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "first draft" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, provider: "kimi", displayName: "Kimi", model: "test", baseUrl: "https://example.com" });
    fireEvent.focus(window);
    await screen.findByText("Kimi · test");
    expect(screen.getByText(/本次使用 DeepSeek.*下次.*会发给 Kimi/)).toBeVisible();
    await act(async () => finish("模拟译文"));
    expect(screen.getByText(/本次使用 DeepSeek.*下次.*会发给 Kimi/)).toBeVisible();
    expect(startTranslation).toHaveBeenCalledOnce();
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("新版译文"), cancel: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "重新翻译" }));
    await screen.findByText("新版译文");
    expect(screen.getByText(/本次使用 Kimi/)).toBeVisible();
    expect(screen.queryByText(/本次使用 DeepSeek/)).toBeNull();
    expect(startTranslation).toHaveBeenCalledTimes(2);
  });

  it("retains the draft when background saving fails", async () => {
    vi.mocked(saveTranslationBackground).mockRejectedValue("无法保存翻译背景");
    renderPage();
    await screen.findByDisplayValue("无人机、机器人与 VLA 论文阅读");
    fireEvent.change(screen.getByLabelText("专业领域与术语偏好"), { target: { value: "英语课程" } });
    fireEvent.click(screen.getByRole("button", { name: "保存背景", hidden: true }));
    await screen.findByText("无法保存翻译背景");
    expect(screen.getByLabelText("专业领域与术语偏好")).toHaveValue("英语课程");
  });
  it("does not send text until explicitly requested and supports streamed output", async () => {
    let delta: (value: string) => void = () => undefined;
    let finish: (value: string) => void = () => undefined;
    vi.mocked(startTranslation).mockImplementation((_text, _target, onDelta) => {
      delta = onDelta;
      return { result: new Promise((resolve) => { finish = resolve; }), cancel: vi.fn().mockResolvedValue(undefined) };
    });
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByRole("textbox", { name: "原文" }), { target: { value: "Hello" } });
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    expect(startTranslation).toHaveBeenCalledWith("Hello", "zh", expect.any(Function));
    act(() => delta("你"));
    expect(screen.getByLabelText("翻译结果")).toHaveTextContent("你");
    await act(async () => finish("你好"));
    expect(screen.getByLabelText("翻译结果")).toHaveTextContent("你好");
    expect(screen.getByRole("status")).toHaveTextContent("翻译完成");
  });

  it("cancels and ignores stale results after editing the source", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let finish: (value: string) => void = () => undefined;
    vi.mocked(startTranslation).mockReturnValue({ result: new Promise((resolve) => { finish = resolve; }), cancel });
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "old" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "new" } });
    expect(cancel).toHaveBeenCalledOnce();
    await act(async () => finish("旧结果"));
    expect(screen.getByLabelText("翻译结果")).not.toHaveTextContent("旧结果");
  });

  it("supports English output and displays API failures without losing input", async () => {
    vi.mocked(startTranslation).mockImplementation(() => ({ result: Promise.reject("额度不足"), cancel: vi.fn().mockResolvedValue(undefined) }));
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "你好" } });
    fireEvent.change(screen.getByLabelText("译文"), { target: { value: "en" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByRole("alert");
    expect(startTranslation).toHaveBeenCalledWith("你好", "en", expect.any(Function));
    expect(screen.getByRole("alert")).toHaveTextContent("额度不足");
    expect(screen.getByLabelText("原文")).toHaveValue("你好");
  });

  it("disables empty and oversized submissions and requires opt-in for the shortcut", async () => {
    vi.mocked(setShortcutEnabled).mockResolvedValue({ supported: true, enabled: true, accessibilityGranted: false });
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    expect(screen.getByRole("button", { name: "翻译" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "a".repeat(8001) } });
    expect(screen.getByRole("button", { name: "翻译" })).toBeDisabled();
    expect(setShortcutEnabled).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "划词设置" }));
    fireEvent.click(screen.getByRole("switch", { name: "开启划词快捷键" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "关闭划词快捷键" })).toHaveAttribute("aria-checked", "true"));
    expect(setShortcutEnabled).toHaveBeenCalledWith(true);
  });

  it("keeps manual popup input through empty, late and duplicate selections until replacement is explicit", async () => {
    let receive!: () => Promise<void>;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      receive = async () => { await handler({ event: "translation-selection", id: 1, payload: undefined }); };
      return () => undefined;
    });
    let resolve!: (selection: Awaited<ReturnType<typeof getTranslationSelection>>) => void;
    vi.mocked(getTranslationSelection).mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("合成译文"), cancel: vi.fn() });
    renderPage(true);
    await waitFor(() => expect(getTranslationSelection).toHaveBeenCalledOnce());
    const input = screen.getByLabelText("原文");
    fireEvent.change(input, { target: { value: "正在输入的原文" } });
    await act(async () => resolve({ id: 1, text: "earlier", message: "" }));
    fireEvent.click(await screen.findByRole("button", { name: "保留原文" }));
    vi.mocked(getTranslationSelection).mockResolvedValueOnce({ id: 2, text: "", message: "手动唤醒" });
    await act(receive);
    expect(input).toHaveValue("正在输入的原文");
    expect(screen.queryByText("手动唤醒")).toBeNull();
    vi.mocked(getTranslationSelection).mockResolvedValue({ id: 4, text: "new text", message: "" });
    await act(receive);
    vi.mocked(getTranslationSelection).mockResolvedValueOnce({ id: 3, text: "out of order", message: "" });
    await act(receive);
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "替换并翻译" }));
    await screen.findByText("翻译完成");
    await act(receive);
    expect(input).toHaveValue("new text");
    expect(startTranslation).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-unsaved=true]")).toBeNull();
  });

  it("keeps popup confirmation open after the first Escape and blocks closing during a save", async () => {
    let finish!: () => void;
    vi.mocked(saveTranslationBackground).mockReturnValueOnce(new Promise((done) => { finish = done; }));
    renderPage(true);
    const field = await screen.findByDisplayValue("无人机、机器人与 VLA 论文阅读");
    fireEvent.click(screen.getByText("翻译背景"));
    fireEvent.change(field, { target: { value: "手动设置" } });
    expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", repeat: true })).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(field).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "保存背景" }));
    expect(document.querySelector("[data-save-pending=true]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭翻译" }));
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => finish());
    expect(document.querySelector("[data-save-pending=true]")).toBeNull();
    expect(field).toHaveValue("手动设置");
  });

  it("keeps an unsubmitted source in memory until a deliberate discard, clear or successful translation", async () => {
    render(<MemoryRouter initialEntries={["/tools/translation"]}>
      <Link to="/">回到首页</Link>
      <Routes>
        <Route path="/tools/translation" element={<TranslationPage />} />
        <Route path="/" element={<p>首页内容</p>} />
      </Routes>
    </MemoryRouter>);
    const input = screen.getByLabelText("原文");
    const home = screen.getByRole("link", { name: "回到首页" });
    fireEvent.change(input, { target: { value: "draft" } });
    fireEvent.click(home);
    expect(screen.getByRole("dialog")).toHaveTextContent("离开后将清空");
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(input).toHaveValue("draft");
    vi.mocked(startTranslation).mockReturnValueOnce({ result: Promise.reject("暂时断网"), cancel: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("暂时断网");
    expect(document.querySelector("[data-unsaved=true]")).not.toBeNull();
    vi.mocked(startTranslation).mockReturnValueOnce({ result: Promise.resolve("草稿"), cancel: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await screen.findByText("翻译完成");
    expect(document.querySelector("[data-unsaved=true]")).toBeNull();
    fireEvent.change(input, { target: { value: "new" } });
    fireEvent.click(home);
    fireEvent.click(screen.getByRole("button", { name: "放弃更改" }));
    expect(await screen.findByText("首页内容")).toBeVisible();
    expect(saveTranslationBackground).not.toHaveBeenCalled();
  });

  it("preserves both background versions and checks the exact visible value even on overwrite", async () => {
    renderPage();
    const field = await screen.findByDisplayValue("无人机、机器人与 VLA 论文阅读");
    fireEvent.click(screen.getByText("翻译背景"));
    fireEvent.change(field, { target: { value: "窗口 A 的草稿" } });
    vi.mocked(getTranslationBackground).mockResolvedValue("窗口 B 的修改");
    fireEvent.focus(window);
    expect(await screen.findByText("窗口 B 的修改")).toBeVisible();
    expect(field).toHaveValue("窗口 A 的草稿");
    expect(saveTranslationBackground).not.toHaveBeenCalled();
    vi.mocked(getTranslationBackground).mockResolvedValue("窗口 B 的第二次修改");
    vi.mocked(saveTranslationBackground).mockRejectedValueOnce("翻译背景已在其他窗口更改");
    fireEvent.click(screen.getByRole("button", { name: "用我的版本覆盖" }));
    expect(await screen.findByText("窗口 B 的第二次修改")).toBeVisible();
    expect(saveTranslationBackground).toHaveBeenCalledWith("窗口 A 的草稿", "窗口 B 的修改");
    expect(field).toHaveValue("窗口 A 的草稿");
    fireEvent.click(screen.getByRole("button", { name: "采用已保存版本" }));
    expect(field).toHaveValue("窗口 B 的第二次修改");
    expect(document.querySelector("[data-unsaved=true]")).toBeNull();
    expect(saveTranslationBackground).toHaveBeenCalledOnce();
  });

  it("does not replace the saved background with a delayed focus response", async () => {
    vi.mocked(getTranslationBackground).mockResolvedValue("");
    renderPage();
    fireEvent.click(screen.getByText("翻译背景"));
    const field = screen.getByLabelText("专业领域与术语偏好");
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue("");
    let finish!: (value: string) => void;
    vi.mocked(getTranslationBackground).mockReturnValueOnce(new Promise((done) => { finish = done; }));
    fireEvent.focus(window);
    fireEvent.change(field, { target: { value: "自己设置的术语" } });
    fireEvent.click(screen.getByRole("button", { name: "保存背景" }));
    await screen.findByText("已保存，下次翻译生效。");
    await act(async () => finish(""));
    expect(field).toHaveValue("自己设置的术语");
    expect(saveTranslationBackground).toHaveBeenCalledWith("自己设置的术语", "");
  });

  it("requires a readable original before saving a background and preserves drafts on a failed refresh", async () => {
    vi.mocked(getTranslationBackground).mockRejectedValueOnce("无法读取翻译背景");
    renderPage();
    fireEvent.click(screen.getByText("翻译背景"));
    const field = screen.getByLabelText("专业领域与术语偏好");
    expect(await screen.findByText("无法读取翻译背景")).toBeVisible();
    expect(field).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: "临时草稿" } });
    vi.mocked(getTranslationBackground).mockRejectedValueOnce("配置文件读取失败");
    fireEvent.focus(window);
    expect(await screen.findByText("配置文件读取失败")).toBeVisible();
    expect(field).toHaveValue("临时草稿");
    expect(document.querySelector("[data-unsaved=true]")).not.toBeNull();
    expect(saveTranslationBackground).not.toHaveBeenCalled();
  });

  it("shows a paste fallback without making an API call when selection is unavailable", async () => {
    renderPage(true);
    await screen.findByText("未读取到选中文字，请手动粘贴");
    expect(startTranslation).not.toHaveBeenCalled();
    expect(screen.getByLabelText("原文")).toHaveValue("");
  });

  it("translates a shortcut selection once and unsubscribes on close", async () => {
    const unsubscribe = vi.fn();
    vi.mocked(listen).mockResolvedValue(unsubscribe);
    vi.mocked(getTranslationSelection).mockResolvedValue({ id: 2, text: "selected", message: "" });
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("选中"), cancel: vi.fn().mockResolvedValue(undefined) });
    const page = renderPage(true);
    await waitFor(() => expect(screen.getByLabelText("翻译结果")).toHaveTextContent("选中"));
    expect(startTranslation).toHaveBeenCalledOnce();
    page.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("keeps permission details separate from requesting access and refreshes the result", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "划词设置" }));
    const request = await screen.findByRole("button", { name: "申请辅助功能权限" });
    expect(screen.getByText(/临时复制选区/)).not.toBeVisible();
    fireEvent.click(screen.getByText("取词权限"));
    expect(screen.getByText(/临时复制选区/)).toBeVisible();
    expect(screen.getByText(/选中文字和翻译背景会发给 DeepSeek/)).toBeVisible();
    expect(requestAccessibility).not.toHaveBeenCalled();
    vi.mocked(requestAccessibility).mockResolvedValue(true);
    vi.mocked(getShortcutStatus).mockResolvedValue({ supported: true, enabled: false, accessibilityGranted: true });
    fireEvent.click(request);
    expect(await screen.findByText("已授权")).toBeVisible();
    expect(requestAccessibility).toHaveBeenCalledOnce();
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("persists selection trigger mode and PDF line-break unwrapping preferences", async () => {
    vi.mocked(getShortcutStatus).mockResolvedValue({ supported: true, enabled: false, accessibilityGranted: true });
    renderPage();
    await screen.findByText("已授权");

    fireEvent.click(screen.getByRole("button", { name: "划词设置" }));
    expect(screen.queryByText(/会将新选区/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "划词即译" }));
    expect(await screen.findByText(/新选区和翻译背景自动发给 DeepSeek/)).toBeVisible();
    await waitFor(() =>
      expect(setSelectionBarPreferences).toHaveBeenCalledWith({
        enabled: false,
        triggerMode: "instant",
        unwrapPdf: true,
      }),
    );

    fireEvent.click(screen.getByRole("switch", { name: "开启 PDF 自动合并断行" }));
    await waitFor(() =>
      expect(setSelectionBarPreferences).toHaveBeenLastCalledWith({
        enabled: false,
        triggerMode: "instant",
        unwrapPdf: false,
      }),
    );
  });

  it("displays the dedicated fast translation model badge and supports switching to fast built-in engine", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({
      configured: true,
      provider: "custom",
      displayName: "ZCGA",
      baseUrl: "https://zcga.example/v1",
      model: "kimi-k2.5",
      translationModel: "gpt-4o-mini",
    });
    vi.mocked(startTranslation).mockReturnValue({
      result: Promise.resolve("统一的4D潜空间。"),
      cancel: vi.fn().mockResolvedValue(undefined),
    });
    renderPage();
    await screen.findByText("ZCGA · gpt-4o-mini（翻译加速）");

    fireEvent.click(screen.getByRole("button", { name: "有道极速" }));
    await waitFor(() =>
      expect(setSelectionBarPreferences).toHaveBeenCalledWith({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      }),
    );
    expect(await screen.findByText("无需 API Key")).toBeInTheDocument();
    expect(screen.getByText(/原文会发给有道/)).toBeVisible();

    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Unified 4D latent space." } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    await waitFor(() =>
      expect(startTranslation).toHaveBeenCalledWith(
        "Unified 4D latent space.",
        "zh",
        expect.any(Function),
        undefined,
        undefined,
        "fast",
      ),
    );
    expect(await screen.findByText("统一的4D潜空间。")).toBeInTheDocument();
  });

  it("keeps an explicit Youdao selection when looking up text in the reading drawer", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: false, provider: "custom", displayName: "", baseUrl: "", model: "" });
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("玩具"), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage();
    expect(await screen.findByRole("link", { name: "配置 AI 服务" })).toHaveAttribute("href", "/settings#ai");
    expect(screen.queryByText("已配置的 AI 服务")).toBeNull();
    expect(screen.getByRole("button", { name: "AI 精译" })).toHaveAttribute("aria-pressed", "true");
    expect(setSelectionBarPreferences).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "a toy example" } });
    expect(await screen.findByText(/请先配置 AI 服务，或切换到有道极速/)).toBeVisible();
    expect(screen.getByRole("button", { name: "翻译" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "有道极速" }));
    await screen.findByText("无需 API Key");
    const source = screen.getByLabelText("原文") as HTMLTextAreaElement;
    expect(source).toHaveValue("a toy example");
    source.focus();
    source.setSelectionRange(2, 5);
    fireEvent.select(source);
    fireEvent.click(screen.getByRole("button", { name: "查词与收藏" }));
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    await screen.findByText("玩具");
    expect(startTranslation).toHaveBeenCalledWith("toy", "zh", expect.any(Function), undefined, "", "fast");
  });

  it("requires a vision model for screenshots, even in fast mode", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: false, provider: "custom", displayName: "", baseUrl: "", model: "" });
    vi.mocked(getSelectionBarPreferences).mockResolvedValue({ enabled: false, triggerMode: "pill", unwrapPdf: true, engine: "fast" });
    renderPage();
    await screen.findByText("无需 API Key");
    fireEvent.change(screen.getByLabelText("上传翻译截图"), { target: { files: [new File(["image"], "test.png", { type: "image/png" })] } });
    await screen.findByAltText("待翻译截图");
    expect(screen.getByRole("alert")).toHaveTextContent("截图需要支持图片输入的 AI 模型");
    expect(screen.queryByLabelText("翻译引擎")).toBeNull();
    expect(screen.getByRole("button", { name: "翻译" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "前往配置" })).toHaveAttribute("href", "/settings#ai");
    fireEvent.click(screen.getByRole("button", { name: "移除截图，改用文本" }));
    expect(screen.getByRole("button", { name: "有道极速" })).toHaveAttribute("aria-pressed", "true");
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("opens shortcut text using the persisted fast engine", async () => {
    vi.mocked(getSelectionBarPreferences).mockResolvedValue({ enabled: false, triggerMode: "pill", unwrapPdf: true, engine: "fast" });
    vi.mocked(getTranslationSelection).mockResolvedValue({ id: 2, text: "Good tools", message: "" });
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("好工具"), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage(true);
    await screen.findByText("好工具");
    expect(startTranslation).toHaveBeenCalledWith("Good tools", "zh", expect.any(Function), undefined, undefined, "fast");
    expect(startTranslation).toHaveBeenCalledOnce();
  });

  it("does not send text to another provider when switching during a translation", async () => {
    let finish!: (text: string) => void;
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.mocked(startTranslation).mockReturnValue({ result: new Promise(resolve => { finish = resolve; }), cancel });
    renderPage();
    await screen.findByText("DeepSeek · test-model");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "draft" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));
    fireEvent.click(screen.getByRole("button", { name: "有道极速" }));
    await screen.findByText("无需 API Key");
    await act(async () => finish("旧结果"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(startTranslation).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("原文")).toHaveValue("draft");
    expect(screen.queryByText("旧结果")).toBeNull();
  });

  it("offers an inline AI recovery button when fast translation fails and translates only on click", async () => {
    vi.mocked(getSelectionBarPreferences).mockResolvedValue({
      enabled: false,
      triggerMode: "pill",
      unwrapPdf: true,
      engine: "fast",
    });
    vi.mocked(startTranslation)
      .mockImplementationOnce(() => ({
        result: Promise.reject("极速翻译未返回有效结果，可切换至 AI 精译"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }))
      .mockImplementationOnce(() => ({
        result: Promise.resolve("AI 精译结果。"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }));

    renderPage();
    await screen.findByText("无需 API Key");
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Unified 4D latent space for world modeling." } });
    fireEvent.click(screen.getByRole("button", { name: "翻译" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("极速翻译未返回有效结果，可切换至 AI 精译");
    expect(startTranslation).toHaveBeenCalledTimes(1);
    expect(startTranslation).toHaveBeenCalledWith(
      "Unified 4D latent space for world modeling.",
      "zh",
      expect.any(Function),
      undefined,
      undefined,
      "fast",
    );

    fireEvent.click(screen.getByRole("button", { name: "改用 AI 精译" }));

    await waitFor(() =>
      expect(startTranslation).toHaveBeenLastCalledWith(
        "Unified 4D latent space for world modeling.",
        "zh",
        expect.any(Function),
      ),
    );
    expect(await screen.findByText("AI 精译结果。")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "改用 AI 精译" })).not.toBeInTheDocument();
  });

  it("clears fast-engine recovery action when a non-fast error replaces the error banner", async () => {
    vi.mocked(getSelectionBarPreferences).mockResolvedValue({
      enabled: false,
      triggerMode: "pill",
      unwrapPdf: true,
      engine: "fast",
    });
    vi.mocked(startTranslation).mockImplementationOnce(() => ({
      result: Promise.reject("极速翻译未返回有效结果，可切换至 AI 精译"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    try {
      renderPage();
      await screen.findByText("无需 API Key");
      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Some text." } });
      fireEvent.click(screen.getByRole("button", { name: "翻译" }));
      expect(await screen.findByRole("button", { name: "改用 AI 精译" })).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: "粘贴" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("无法读取剪贴板");
      expect(screen.queryByRole("button", { name: "改用 AI 精译" })).not.toBeInTheDocument();
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("hides AI recovery in the embedded reading drawer when AI is unconfigured", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: false, provider: "custom", displayName: "", baseUrl: "", model: "" });
    vi.mocked(getSelectionBarPreferences).mockResolvedValue({ enabled: false, triggerMode: "pill", unwrapPdf: true, engine: "fast" });
    vi.mocked(startTranslation).mockImplementationOnce(() => ({
      result: Promise.reject("极速词典未返回有效释义，可切换至 AI 精译"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }));
    renderPage();
    await screen.findByText("无需 API Key");
    const source = screen.getByLabelText("原文") as HTMLTextAreaElement;
    fireEvent.change(source, { target: { value: "a toy example" } });
    source.focus();
    source.setSelectionRange(2, 5);
    fireEvent.select(source);
    fireEvent.click(screen.getByRole("button", { name: "查词与收藏" }));
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("极速词典未返回有效释义");
    expect(screen.queryByRole("button", { name: "改用 AI 精译" })).not.toBeInTheDocument();
  });

  it("shows macOS offline translation labels and privacy copy when installed and refreshes on target change", async () => {
    const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
    win.__TAURI_INTERNALS__ = {};
    try {
      vi.mocked(getSelectionBarPreferences).mockResolvedValue({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      });
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === "apple_translation_status") {
          return { available: true, status: "installed", engineLabel: "系统离线" };
        }
        return undefined;
      });
      vi.mocked(startTranslation).mockReturnValue({
        result: Promise.resolve("具身世界模型。"),
        cancel: vi.fn().mockResolvedValue(undefined),
      });

      renderPage();
      expect(await screen.findByRole("button", { name: "系统离线" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "有道极速" })).not.toBeInTheDocument();
      expect(screen.getByText("macOS 系统自带离线翻译，不上传原文")).toBeVisible();
      expect(screen.getByText(/macOS 系统自带离线翻译，不上传原文，也不附带翻译背景/)).toBeVisible();
      expect(screen.queryByText(/原文会发给有道/)).not.toBeInTheDocument();
      expect(invoke).toHaveBeenCalledWith("apple_translation_status", { target: "zh" });

      fireEvent.change(screen.getByLabelText("译文"), { target: { value: "en" } });
      await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("apple_translation_status", { target: "en" }),
      );
    } finally {
      delete win.__TAURI_INTERNALS__;
    }
  });

  it("downloads the Apple language pack from the download-required error and auto-retries fast translation", async () => {
    const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
    win.__TAURI_INTERNALS__ = {};
    try {
      let resolvePrepare!: (status: string) => void;
      vi.mocked(getSelectionBarPreferences).mockResolvedValue({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      });
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === "apple_translation_status") {
          return { available: true, status: "supported", engineLabel: "系统离线" };
        }
        if (command === "prepare_apple_translation") {
          return new Promise<string>((resolve) => { resolvePrepare = resolve; });
        }
        return undefined;
      });
      vi.mocked(startTranslation)
        .mockImplementationOnce(() => ({
          result: Promise.reject("系统离线语言包尚未下载，请先下载「英语 / 简体中文」系统语言包，或切换至 AI 精译"),
          cancel: vi.fn().mockResolvedValue(undefined),
        }))
        .mockImplementationOnce(() => ({
          result: Promise.resolve("基于离线模型的翻译结果。"),
          cancel: vi.fn().mockResolvedValue(undefined),
        }));

      renderPage();
      expect(await screen.findByText("macOS 系统离线翻译（需先下载语言包）")).toBeVisible();
      // Inline download button is shown proactively when supported.
      expect(screen.getByRole("button", { name: "下载系统语言包" })).toBeVisible();

      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Offline translation test." } });
      fireEvent.click(screen.getByRole("button", { name: "翻译" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("系统离线语言包尚未下载");
      // Exactly one download button and one AI recovery button side-by-side.
      const downloadButton = screen.getByRole("button", { name: "下载系统语言包" });
      expect(downloadButton).toBeVisible();
      expect(screen.getByRole("button", { name: "改用 AI 精译" })).toBeVisible();
      expect(startTranslation).toHaveBeenCalledTimes(1);

      fireEvent.click(downloadButton);
      expect(screen.getByRole("button", { name: "正在下载语言包…" })).toBeDisabled();
      expect(invoke).toHaveBeenCalledWith("prepare_apple_translation", { target: "zh" });

      await act(async () => { resolvePrepare("installed"); });

      await waitFor(() =>
        expect(startTranslation).toHaveBeenLastCalledWith(
          "Offline translation test.",
          "zh",
          expect.any(Function),
          undefined,
          undefined,
          "fast",
        ),
      );
      expect(await screen.findByText("基于离线模型的翻译结果。")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByText("macOS 系统自带离线翻译，不上传原文")).toBeVisible();
    } finally {
      delete win.__TAURI_INTERNALS__;
    }
  });

  it("shows a clean cancellation error without auto-sending to AI when Apple language pack download is incomplete", async () => {
    const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
    win.__TAURI_INTERNALS__ = {};
    try {
      vi.mocked(getSelectionBarPreferences).mockResolvedValue({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      });
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === "apple_translation_status") {
          return { available: true, status: "supported", engineLabel: "系统离线" };
        }
        if (command === "prepare_apple_translation") return "supported";
        return undefined;
      });
      vi.mocked(startTranslation).mockImplementationOnce(() => ({
        result: Promise.reject("系统离线语言包尚未下载，请先下载「英语 / 简体中文」系统语言包，或切换至 AI 精译"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }));

      renderPage();
      await screen.findByText("macOS 系统离线翻译（需先下载语言包）");
      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Offline translation test." } });
      fireEvent.click(screen.getByRole("button", { name: "翻译" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("系统离线语言包尚未下载");

      fireEvent.click(screen.getByRole("button", { name: "下载系统语言包" }));
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent("系统离线语言包尚未安装完成，可在系统设置下载或改用 AI 精译"),
      );
      expect(startTranslation).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "改用 AI 精译" })).toBeVisible();
    } finally {
      delete win.__TAURI_INTERNALS__;
    }
  });

  it("clears stale fast-translation errors when switching target language via selector or Chinese hint", async () => {
    const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
    win.__TAURI_INTERNALS__ = {};
    try {
      vi.mocked(getSelectionBarPreferences).mockResolvedValue({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      });
      vi.mocked(invoke).mockImplementation(async (command, payload) => {
        if (command === "apple_translation_status") {
          const target = (payload as { target?: string } | undefined)?.target;
          return {
            available: true,
            status: target === "en" ? "installed" : "supported",
            engineLabel: "系统离线",
          };
        }
        return undefined;
      });
      vi.mocked(startTranslation).mockImplementationOnce(() => ({
        result: Promise.reject("系统离线语言包尚未下载，请先下载「英语 / 简体中文」系统语言包，或切换至 AI 精译"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }));

      renderPage();
      await screen.findByText("macOS 系统离线翻译（需先下载语言包）");
      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Offline translation test." } });
      fireEvent.click(screen.getByRole("button", { name: "翻译" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("系统离线语言包尚未下载");

      fireEvent.change(screen.getByLabelText("译文"), { target: { value: "en" } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "下载系统语言包" })).not.toBeInTheDocument(),
      );

      // Switch back to zh, enter Chinese-only text, trigger an error, and verify "切换为 English" clears it.
      fireEvent.change(screen.getByLabelText("译文"), { target: { value: "zh" } });
      fireEvent.change(screen.getByLabelText("原文"), { target: { value: "这是一段中文" } });
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === "apple_translation_status") {
          return { available: true, status: "supported", engineLabel: "系统离线" };
        }
        if (command === "prepare_apple_translation") return "supported";
        return undefined;
      });
      fireEvent.click(await screen.findByRole("button", { name: "下载系统语言包" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("系统离线语言包尚未安装完成");
      fireEvent.click(screen.getByRole("button", { name: "切换为 English" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByLabelText("译文")).toHaveValue("en");
    } finally {
      delete win.__TAURI_INTERNALS__;
    }
  });

  it("attributes immediate popup fast translations to macOS offline translation instead of Youdao", async () => {
    const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
    win.__TAURI_INTERNALS__ = {};
    try {
      vi.mocked(getSelectionBarPreferences).mockResolvedValue({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      });
      vi.mocked(getTranslationSelection).mockResolvedValue({
        id: 2,
        text: "Good tools",
        message: "",
      });
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === "apple_translation_status") {
          return { available: true, status: "installed", engineLabel: "系统离线" };
        }
        return undefined;
      });
      vi.mocked(startTranslation).mockReturnValue({
        result: Promise.resolve("好工具"),
        cancel: vi.fn().mockResolvedValue(undefined),
      });

      renderPage(true);
      expect(await screen.findByText("好工具")).toBeInTheDocument();
      expect(screen.getByText(/本次使用 macOS 系统自带离线翻译，不上传原文/)).toBeVisible();
      expect(screen.queryByText(/本次使用有道/)).not.toBeInTheDocument();
    } finally {
      delete win.__TAURI_INTERNALS__;
    }
  });
});
