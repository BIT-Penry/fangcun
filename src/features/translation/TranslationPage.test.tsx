import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TranslationPage } from "./TranslationPage";
import { getAiServiceConfig } from "../../shared/aiService";
import {
  getShortcutStatus, getTranslationSelection, setShortcutEnabled, startTranslation,
  getTranslationBackground, saveTranslationBackground,
  getSelectionBarPreferences, setSelectionBarPreferences,
} from "./translationService";
import { listen } from "@tauri-apps/api/event";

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
  vi.mocked(getTranslationBackground).mockResolvedValue("无人机、机器人与 VLA 论文阅读");
  vi.mocked(saveTranslationBackground).mockResolvedValue(undefined);
  vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, provider: "deepseek", displayName: "DeepSeek", baseUrl: "https://example.com", model: "test-model" });
  vi.mocked(getShortcutStatus).mockResolvedValue({ supported: true, enabled: false, accessibilityGranted: false });
  vi.mocked(getSelectionBarPreferences).mockResolvedValue({ enabled: false, triggerMode: "pill", unwrapPdf: true });
  vi.mocked(setSelectionBarPreferences).mockImplementation(async (prefs) => prefs);
  vi.mocked(listen).mockResolvedValue(vi.fn());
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
    expect(screen.getByLabelText("你的学习领域与术语偏好")).toHaveValue("无人机、机器人与 VLA 论文阅读");
  });

  it("allows a configured OpenAI-compatible provider to translate a pasted image", async () => {
    vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("截图译文"), cancel: vi.fn().mockResolvedValue(undefined) });
    renderPage(true);
    await screen.findByText("DeepSeek · test-model");
    fireEvent.paste(screen.getByLabelText("原文"), { clipboardData: { items: [{ type: "image/png", getAsFile: () => new File(["image"], "paste.png", { type: "image/png" }) }] } });
    await screen.findByAltText("待翻译截图");
    expect(screen.getByText(/截图翻译使用当前配置的 DeepSeek · test-model/)).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: "一键清空" }));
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
    await waitFor(() => expect(screen.getByLabelText("你的学习领域与术语偏好")).toHaveValue("无人机、机器人与 VLA 论文阅读"));
    fireEvent.change(screen.getByLabelText("你的学习领域与术语偏好"), { target: { value: "机械臂控制" } });
    expect(saveTranslationBackground).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "保存背景", hidden: true }));
    await screen.findByText("已保存，下一次翻译生效（翻译页与浮窗共用）");
    expect(saveTranslationBackground).toHaveBeenCalledWith("机械臂控制");
    expect(startTranslation).not.toHaveBeenCalled();
  });

  it("retains the draft when background saving fails", async () => {
    vi.mocked(saveTranslationBackground).mockRejectedValue("无法保存翻译背景");
    renderPage();
    await screen.findByDisplayValue("无人机、机器人与 VLA 论文阅读");
    fireEvent.change(screen.getByLabelText("你的学习领域与术语偏好"), { target: { value: "英语课程" } });
    fireEvent.click(screen.getByRole("button", { name: "保存背景", hidden: true }));
    await screen.findByText("无法保存翻译背景");
    expect(screen.getByLabelText("你的学习领域与术语偏好")).toHaveValue("英语课程");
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
    fireEvent.change(screen.getByLabelText("原文"), { target: { value: "Hello" } });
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
    fireEvent.click(screen.getByRole("switch", { name: "开启划词快捷键" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "关闭划词快捷键" })).toHaveAttribute("aria-checked", "true"));
    expect(setShortcutEnabled).toHaveBeenCalledWith(true);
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

  it("persists selection trigger mode and PDF line-break unwrapping preferences", async () => {
    vi.mocked(getShortcutStatus).mockResolvedValue({ supported: true, enabled: false, accessibilityGranted: true });
    renderPage();
    await screen.findByText("辅助功能已就绪");

    fireEvent.click(screen.getByRole("button", { name: "划词即译" }));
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

    fireEvent.click(screen.getByRole("button", { name: "⚡ 极速秒译" }));
    await waitFor(() =>
      expect(setSelectionBarPreferences).toHaveBeenCalledWith({
        enabled: false,
        triggerMode: "pill",
        unwrapPdf: true,
        engine: "fast",
      }),
    );
    expect(await screen.findByText("极速引擎 · 免配置直连")).toBeInTheDocument();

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
});
