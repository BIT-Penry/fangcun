import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SelectionBar } from "./SelectionBar";
import { startTranslation } from "./translationService";
import { listen } from "@tauri-apps/api/event";

const startDragging = vi.fn().mockResolvedValue(undefined);
const startResizeDragging = vi.fn().mockResolvedValue(undefined);

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./translationService", async (importOriginal) => ({
  ...await importOriginal<typeof import("./translationService")>(), startTranslation: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ startDragging, startResizeDragging }) }));
beforeEach(() => {
  vi.resetAllMocks();
  try { window.localStorage.clear(); } catch { /* ignore */ }
  vi.mocked(invoke).mockResolvedValue("quadrotor");
  startDragging.mockResolvedValue(undefined); startResizeDragging.mockResolvedValue(undefined);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("四旋翼飞行器"), cancel: vi.fn().mockResolvedValue(undefined) });
});

it("does not request anything until the user chooses an action", async () => {
  render(<SelectionBar />);
  expect(invoke).not.toHaveBeenCalled();
  expect(startTranslation).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "翻译" })).toHaveAttribute("title", "翻译所选文字");
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "translate" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  expect(screen.queryByText("quadrotor")).not.toBeInTheDocument();
  expect(screen.getByLabelText("目标语言")).toHaveValue("zh");
  expect(invoke).toHaveBeenCalledWith("selection_bar_resize", expect.objectContaining({ height: expect.any(Number) }));
  expect(invoke).not.toHaveBeenCalledWith("open_translation_popup");
});
it("pins the expanded window without changing the translation target", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => command === "set_selection_bar_pinned" ? true : "quadrotor");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await screen.findByText("四旋翼飞行器");
  fireEvent.click(screen.getByRole("button", { name: "固定浮窗" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_selection_bar_pinned", { pinned: true }));
  expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("目标语言")).toHaveValue("zh");
});
it("clears a pinned old result when a new selection is detected", async () => {
  let resetListener: ((event: { payload: boolean }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: boolean }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => command === "set_selection_bar_pinned" ? true : "quadrotor");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "固定浮窗" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true"));
  const resizeCalls = vi.mocked(invoke).mock.calls.filter(([command]) => command === "selection_bar_resize").length;

  act(() => resetListener?.({ payload: true }));

  expect(screen.queryByText("四旋翼飞行器")).not.toBeInTheDocument();
  expect(await screen.findByText("已获取新选区")).toBeInTheDocument();
  expect(screen.getByLabelText("目标语言")).toHaveValue("zh");
  expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true");
  expect(startTranslation).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true");
  expect(startTranslation).toHaveBeenCalledTimes(2);
  expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "selection_bar_resize")).toHaveLength(resizeCalls);
});
it("automatically translates new selections only after explicit opt-in", async () => {
  let resetListener: ((event: { payload: boolean }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: boolean }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => command === "set_selection_bar_pinned" ? true : "quadrotor");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "固定浮窗" }));
  const autoButton = await screen.findByRole("button", { name: "开启自动翻译" });
  fireEvent.click(autoButton);
  expect(screen.getByRole("button", { name: "关闭自动翻译" })).toHaveAttribute("aria-pressed", "true");

  act(() => resetListener?.({ payload: true }));

  await waitFor(() => expect(startTranslation).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("已获取新选区")).not.toBeInTheDocument();
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "关闭自动翻译" })).toHaveAttribute("aria-pressed", "true");
});
it("uses native window movement and resize gestures", async () => {
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await screen.findByText("四旋翼飞行器");
  fireEvent.mouseDown(screen.getByTitle("按住拖动浮窗"), { button: 0 });
  fireEvent.mouseDown(screen.getByRole("button", { name: "调整浮窗大小" }), { button: 0 });
  expect(startDragging).toHaveBeenCalledOnce();
  expect(startResizeDragging).toHaveBeenCalledWith("SouthEast");
});
it("offers dictionary and dismiss actions without reading the clipboard", async () => {
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "查词" }));
  await screen.findByText("四旋翼飞行器");
  expect(screen.getByText("quadrotor")).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "dictionary" });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "dismiss" });
});
it("shows a failure rather than implying translation succeeded", async () => {
  vi.mocked(invoke).mockRejectedValue("选区已失效，请重新选择");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("选区已失效");
});

it("cancels a dismissed result and ignores late output", async () => {
  let finish!: (text: string) => void;
  const cancel = vi.fn().mockResolvedValue(undefined);
  vi.mocked(startTranslation).mockReturnValue({ result: new Promise((resolve) => { finish = resolve; }), cancel });
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await waitFor(() => expect(startTranslation).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "关闭浮条" }));
  await act(async () => { finish("不应显示的旧结果"); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(screen.queryByText("不应显示的旧结果")).not.toBeInTheDocument();
});

it("auto-routes instant selections to dictionary for single words and unwraps PDF sentences", async () => {
  let resetListener: ((event: { payload: unknown }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: unknown }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "selection_bar_action") return "visuomo-\ntor whole-\nbody control.";
    return undefined;
  });
  vi.mocked(startTranslation).mockReturnValue({
    result: Promise.resolve("视觉运动全身控制。"),
    cancel: vi.fn().mockResolvedValue(undefined),
  });

  render(<SelectionBar />);
  act(() => {
    resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, error: "" } });
  });

  await waitFor(() =>
    expect(startTranslation).toHaveBeenCalledWith(
      "visuomotor whole-body control.",
      "zh",
      expect.any(Function),
      undefined,
      undefined,
    ),
  );
  expect(await screen.findByText("视觉运动全身控制。")).toBeInTheDocument();

  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "selection_bar_action") return "proprioception";
    if (command === "save_selection_vocabulary") return true;
    return undefined;
  });
  vi.mocked(startTranslation).mockReturnValue({
    result: Promise.resolve("音标：英 /ˌprəʊ.pri.əʊˈsep.ʃən/\n\n- 名词：本体感受"),
    cancel: vi.fn().mockResolvedValue(undefined),
  });

  act(() => {
    resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, error: "" } });
  });

  await waitFor(() =>
    expect(startTranslation).toHaveBeenLastCalledWith(
      "proprioception",
      "zh",
      expect.any(Function),
      undefined,
      "",
    ),
  );
  expect(await screen.findByText("英 /ˌprəʊ.pri.əʊˈsep.ʃən/")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "收藏到单词本" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("save_selection_vocabulary", {
      term: "proprioception",
      definition: "音标：英 /ˌprəʊ.pri.əʊˈsep.ʃən/\n\n- 名词：本体感受",
      context: "",
    }),
  );
  expect(await screen.findByText("已收藏")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "在大浮窗打开" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "open_studio" }));
});

it("offers an explicit paste-and-translate fallback when Chrome PDF or canvas blocks AX selection", async () => {
  let resetListener: ((event: { payload: unknown }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: unknown }) => void;
    return () => undefined;
  });
  const readText = vi.fn().mockResolvedValue("We optimize tra-\njectory tracking.");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  vi.mocked(startTranslation).mockReturnValue({
    result: Promise.resolve("我们优化轨迹跟踪。"),
    cancel: vi.fn().mockResolvedValue(undefined),
  });

  render(<SelectionBar />);
  act(() => {
    resetListener?.({
      payload: {
        pinned: false,
        instant: true,
        unwrapPdf: true,
        error: "未读取到选中文字；若在浏览器内置 PDF 或画布中，请按 ⌘C 后点下方粘贴即译",
      },
    });
  });

  expect(await screen.findByRole("alert")).toHaveTextContent("浏览器内置 PDF");
  expect(readText).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "粘贴并翻译" }));
  await waitFor(() =>
    expect(startTranslation).toHaveBeenCalledWith(
      "We optimize trajectory tracking.",
      "zh",
      expect.any(Function),
      undefined,
      undefined,
    ),
  );
  expect(await screen.findByText("我们优化轨迹跟踪。")).toBeInTheDocument();
});

it("accepts Ctrl+V in the Windows fallback without requesting clipboard access", async () => {
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  const readText = vi.fn();
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  try {
    let send: ((event: { payload: unknown }) => void) | undefined;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      send = handler as typeof send;
      return () => undefined;
    });
    render(<SelectionBar />);
    act(() => send?.({ payload: { instant: true, error: "未读取到选中文字", engine: "fast" } }));
    const target = await screen.findByRole("textbox", { name: "手动粘贴选区" });
    expect(startTranslation).not.toHaveBeenCalled();
    fireEvent.paste(target, { clipboardData: { getData: () => "The sun rises in the east." } });
    await waitFor(() => expect(startTranslation).toHaveBeenCalledWith(
      "The sun rises in the east.", "zh", expect.any(Function), undefined, undefined, "fast",
    ));
    expect(readText).not.toHaveBeenCalled();
  } finally {
    platform.mockRestore();
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("switches between fast built-in engine and AI engine and persists the choice", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "selection_bar_action") return "Unified 4D latent space.";
    if (command === "set_selection_bar_engine") return "fast";
    return undefined;
  });
  vi.mocked(startTranslation)
    .mockReturnValueOnce({ result: Promise.resolve("统一的 4D 潜空间。"), cancel: vi.fn().mockResolvedValue(undefined) })
    .mockReturnValueOnce({ result: Promise.resolve("统一的4D潜在空间。"), cancel: vi.fn().mockResolvedValue(undefined) });

  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("统一的 4D 潜空间。")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "有道" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_selection_bar_engine", { engine: "fast" }));
  await waitFor(() =>
    expect(startTranslation).toHaveBeenLastCalledWith(
      "Unified 4D latent space.",
      "zh",
      expect.any(Function),
      undefined,
      undefined,
      "fast",
    ),
  );
  expect(await screen.findByText("统一的4D潜在空间。")).toBeInTheDocument();
});

it("does not confirm a failed save and keeps the existing entry on retry", async () => {
  let fail!: (reason: string) => void;
  let first = true;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "selection_bar_action") return "seaside";
    if (command === "save_selection_vocabulary") {
      if (!first) return false;
      first = false;
      return new Promise((_, reject) => { fail = reject; });
    }
  });
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "查词" }));
  const save = await screen.findByRole("button", { name: "收藏到单词本" });
  fireEvent.click(save);
  expect(save).toBeDisabled();
  expect(screen.queryByText("已收藏")).toBeNull();
  await act(async () => fail("写入单词本失败，请重试"));
  expect(screen.getByRole("alert")).toHaveTextContent("写入单词本失败");
  fireEvent.click(save);
  expect(await screen.findByText("原词本和释义已保留")).toBeVisible();
  expect(save).toBeDisabled();
});

it("offers an inline AI recovery button on fast-translation error without auto-sending to AI", async () => {
  let resetListener: ((event: { payload: unknown }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: unknown }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "selection_bar_action") return "WorldLatent formulates a unified 4D latent space for world perception and generation.";
    if (command === "set_selection_bar_engine") return "ai";
    return undefined;
  });
  vi.mocked(startTranslation)
    .mockImplementationOnce(() => ({
      result: Promise.reject("极速翻译未返回有效结果，可切换至 AI 精译"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }))
    .mockImplementationOnce(() => ({
      result: Promise.resolve("WorldLatent 构建了统一的 4D 潜空间。"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }));

  render(<SelectionBar />);
  act(() => {
    resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, engine: "fast", error: "" } });
  });

  expect(await screen.findByRole("alert")).toHaveTextContent("极速翻译未返回有效结果，可切换至 AI 精译");
  // Must NOT auto-send to AI before the user explicitly clicks recovery.
  expect(startTranslation).toHaveBeenCalledTimes(1);
  expect(startTranslation).toHaveBeenCalledWith(
    "WorldLatent formulates a unified 4D latent space for world perception and generation.",
    "zh",
    expect.any(Function),
    undefined,
    undefined,
    "fast",
  );

  const recoverButton = screen.getByRole("button", { name: "改用 AI 精译" });
  expect(recoverButton).toBeVisible();

  fireEvent.click(recoverButton);

  await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_selection_bar_engine", { engine: "ai" }));
  await waitFor(() =>
    expect(startTranslation).toHaveBeenLastCalledWith(
      "WorldLatent formulates a unified 4D latent space for world perception and generation.",
      "zh",
      expect.any(Function),
      undefined,
      undefined,
    ),
  );
  expect(await screen.findByText("WorldLatent 构建了统一的 4D 潜空间。")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "改用 AI 精译" })).not.toBeInTheDocument();
});

it("clears fast-translation error and triggers AI translation when clicking the top-right AI toggle", async () => {
  let resetListener: ((event: { payload: unknown }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: unknown }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "selection_bar_action") return "Long academic sentence that Youdao rejected.";
    if (command === "set_selection_bar_engine") return "ai";
    return undefined;
  });
  vi.mocked(startTranslation)
    .mockImplementationOnce(() => ({
      result: Promise.reject("极速翻译未返回有效结果，可切换至 AI 精译"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }))
    .mockImplementationOnce(() => ({
      result: Promise.resolve("被有道拒绝的长学术句子。"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }));

  render(<SelectionBar />);
  act(() => {
    resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, engine: "fast", error: "" } });
  });

  expect(await screen.findByRole("alert")).toHaveTextContent("极速翻译未返回有效结果");
  expect(startTranslation).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "AI" }));

  await waitFor(() =>
    expect(startTranslation).toHaveBeenLastCalledWith(
      "Long academic sentence that Youdao rejected.",
      "zh",
      expect.any(Function),
      undefined,
      undefined,
    ),
  );
  expect(await screen.findByText("被有道拒绝的长学术句子。")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not show the fast-engine AI recovery button when AI translation itself fails", async () => {
  vi.mocked(invoke).mockResolvedValue("Test AI error.");
  vi.mocked(startTranslation).mockImplementationOnce(() => ({
    result: Promise.reject("翻译服务暂不可用（503）"),
    cancel: vi.fn().mockResolvedValue(undefined),
  }));

  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("翻译服务暂不可用（503）");
  expect(screen.queryByRole("button", { name: "改用 AI 精译" })).not.toBeInTheDocument();
});

it("shows macOS offline labels in translate mode while keeping Youdao in dictionary mode", async () => {
  const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
  win.__TAURI_INTERNALS__ = {};
  try {
    let resetListener: ((event: { payload: unknown }) => void) | undefined;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      resetListener = handler as (event: { payload: unknown }) => void;
      return () => undefined;
    });
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "get_selection_bar_state") return null;
      if (command === "apple_translation_status") {
        return { available: true, status: "installed", engineLabel: "系统离线" };
      }
      if (command === "selection_bar_action") return "Embodied AI world model.";
      return undefined;
    });
    vi.mocked(startTranslation).mockReturnValue({
      result: Promise.resolve("具身智能世界模型。"),
      cancel: vi.fn().mockResolvedValue(undefined),
    });

    render(<SelectionBar />);
    act(() => {
      resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, engine: "fast", error: "" } });
    });

    expect(await screen.findByText("具身智能世界模型。")).toBeInTheDocument();
    expect(screen.getByText("系统离线")).toBeVisible();
    const systemButton = screen.getByRole("button", { name: "系统" });
    expect(systemButton).toHaveAttribute("aria-pressed", "true");
    expect(systemButton).toHaveAttribute("title", "macOS 系统自带离线翻译，不上传原文");
    expect(screen.queryByRole("button", { name: "有道" })).not.toBeInTheDocument();
    expect(screen.getByText("macOS 系统自带离线翻译，不上传原文")).toBeVisible();

    // Switching target refreshes Apple status for the new target language.
    fireEvent.change(screen.getByLabelText("目标语言"), { target: { value: "en" } });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("apple_translation_status", { target: "en" }),
    );

    // Dictionary mode must keep Youdao labels and never switch to 系统离线.
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "apple_translation_status") {
        return { available: true, status: "installed", engineLabel: "系统离线" };
      }
      if (command === "selection_bar_action") return "proprioception";
      return undefined;
    });
    fireEvent.click(screen.getByRole("button", { name: "查词" }));
    await screen.findByText("proprioception");
    expect(screen.getByRole("button", { name: "有道" })).toBeVisible();
    expect(screen.getByText("词典 · 极速")).toBeVisible();
    expect(screen.queryByRole("button", { name: "系统" })).not.toBeInTheDocument();
  } finally {
    delete win.__TAURI_INTERNALS__;
  }
});

it("downloads Apple language pack on click, guards Escape while preparing, and auto-retries offline translation", async () => {
  const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
  win.__TAURI_INTERNALS__ = {};
  try {
    let resetListener: ((event: { payload: unknown }) => void) | undefined;
    let resolvePrepare!: (status: string) => void;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      resetListener = handler as (event: { payload: unknown }) => void;
      return () => undefined;
    });
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "get_selection_bar_state") return null;
      if (command === "apple_translation_status") {
        return { available: true, status: "supported", engineLabel: "系统离线" };
      }
      if (command === "prepare_apple_translation") {
        return new Promise<string>((resolve) => { resolvePrepare = resolve; });
      }
      if (command === "selection_bar_action") return "Whole-body loco-manipulation.";
      return undefined;
    });
    vi.mocked(startTranslation)
      .mockImplementationOnce(() => ({
        result: Promise.reject("系统离线语言包尚未下载，请先下载「英语 / 简体中文」系统语言包，或切换至 AI 精译"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }))
      .mockImplementationOnce(() => ({
        result: Promise.resolve("全身移动操作。"),
        cancel: vi.fn().mockResolvedValue(undefined),
      }));

    render(<SelectionBar />);
    act(() => {
      resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, engine: "fast", error: "" } });
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("系统离线语言包尚未下载");
    const downloadButton = screen.getByRole("button", { name: "下载系统语言包" });
    const aiButton = screen.getByRole("button", { name: "改用 AI 精译" });
    expect(downloadButton).toBeVisible();
    expect(aiButton).toBeVisible();
    expect(startTranslation).toHaveBeenCalledTimes(1);

    fireEvent.click(downloadButton);
    expect(screen.getByRole("button", { name: "正在下载语言包…" })).toBeDisabled();
    expect(invoke).toHaveBeenCalledWith("prepare_apple_translation", { target: "zh" });

    // Escape must not dismiss the bar while macOS download sheet is in flight.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(invoke).not.toHaveBeenCalledWith("selection_bar_action", { action: "dismiss" });

    await act(async () => { resolvePrepare("installed"); });

    await waitFor(() =>
      expect(startTranslation).toHaveBeenLastCalledWith(
        "Whole-body loco-manipulation.",
        "zh",
        expect.any(Function),
        undefined,
        undefined,
        "fast",
      ),
    );
    expect(await screen.findByText("全身移动操作。")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "系统" })).toHaveAttribute("title", "macOS 系统自带离线翻译，不上传原文");
  } finally {
    delete win.__TAURI_INTERNALS__;
  }
});

it("keeps clean error and recovery choices if the user cancels the Apple language pack download", async () => {
  const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> };
  win.__TAURI_INTERNALS__ = {};
  try {
    let resetListener: ((event: { payload: unknown }) => void) | undefined;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      resetListener = handler as (event: { payload: unknown }) => void;
      return () => undefined;
    });
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "get_selection_bar_state") return null;
      if (command === "apple_translation_status") {
        return { available: true, status: "supported", engineLabel: "系统离线" };
      }
      if (command === "prepare_apple_translation") return "supported";
      if (command === "selection_bar_action") return "Optical flow navigation.";
      return undefined;
    });
    vi.mocked(startTranslation).mockImplementationOnce(() => ({
      result: Promise.reject("系统离线语言包尚未下载，请先下载「英语 / 简体中文」系统语言包，或切换至 AI 精译"),
      cancel: vi.fn().mockResolvedValue(undefined),
    }));

    render(<SelectionBar />);
    act(() => {
      resetListener?.({ payload: { pinned: false, instant: true, unwrapPdf: true, engine: "fast", error: "" } });
    });

    fireEvent.click(await screen.findByRole("button", { name: "下载系统语言包" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("系统离线语言包尚未安装完成，可在系统设置下载或改用 AI 精译");
    // Must not auto-retry AI or fast translation after cancellation.
    expect(startTranslation).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "下载系统语言包" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "改用 AI 精译" })).toBeEnabled();
  } finally {
    delete win.__TAURI_INTERNALS__;
  }
});
