import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTauri } from "@tauri-apps/api/core";
import { readFile, stat } from "@tauri-apps/plugin-fs";
import { getAiServiceConfig, recognizeFormula } from "../../shared/aiService";
import { FormulaPage } from "./FormulaPage";

const onDragDropEvent = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent }) }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(), stat: vi.fn() }));

vi.mock("../../shared/aiService", () => ({
  getAiServiceConfig: vi.fn(),
  recognizeFormula: vi.fn(),
}));

const recentKey = "fangcun:formula:recent";
const button = (name: string) => screen.getByRole("button", { name });
const edit = (value: string) => fireEvent.change(screen.getByLabelText("LaTeX 源码"), { target: { value } });
const chooseImage = (name: string) => fireEvent.change(screen.getByLabelText("选择公式图片"), {
  target: { files: [new File([name], name, { type: "image/png" })] },
});

async function recognizedFormula() {
  vi.mocked(recognizeFormula).mockResolvedValue({ latex: "x+y" });
  render(<MemoryRouter initialEntries={["/tools/formula"]}>
    <Routes>
      <Route path="/tools/formula" element={<FormulaPage />} />
      <Route path="/tools" element={<h1>工具箱</h1>} />
      <Route path="/settings" element={<h1>设置</h1>} />
    </Routes>
  </MemoryRouter>);
  chooseImage("initial.png");
  await screen.findByText("initial.png");
  fireEvent.click(button("识别公式"));
  return screen.findByLabelText("LaTeX 源码");
}

describe("FormulaPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const records = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => records.set(key, value),
      removeItem: (key: string) => records.delete(key),
    });
    vi.mocked(getAiServiceConfig).mockResolvedValue({
      configured: true,
      provider: "kimi",
      displayName: "Kimi",
      baseUrl: "https://api.moonshot.cn/v1",
      model: "kimi-k3",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps corrections when cancelling recognition, image reset, history or either page link", async () => {
    localStorage.setItem(recentKey, JSON.stringify(["b^2"]));
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const field = await recognizedFormula();
    edit("x+y+z+myUniqueEdit");
    expect(field).toHaveAttribute("data-unsaved", "true");
    for (const action of [button("识别公式"), button("重新选择"), button("b^2"),
      screen.getByRole("link", { name: "返回工具箱" }), screen.getByRole("link", { name: "更换模型" })]) {
      await act(async () => { fireEvent.click(action); });
      expect(field).toHaveValue("x+y+z+myUniqueEdit");
      expect(field).toHaveAttribute("data-unsaved", "true");
    }
    expect(ask).toHaveBeenCalledTimes(5);
    expect(recognizeFormula).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(recentKey)).toBe(JSON.stringify(["x+y", "b^2"]));
    ask.mockReturnValue(true);
    await act(async () => { fireEvent.click(button("b^2")); });
    expect(field).toHaveValue("b^2");
    expect(field).not.toHaveAttribute("data-unsaved");
    edit("x-z");
    await act(async () => { fireEvent.click(screen.getByRole("link", { name: "返回工具箱" })); });
    expect(screen.getByRole("heading", { name: "工具箱" })).toBeVisible();
  });

  it("protects newer edits while re-recognition runs and keeps drafts after failure", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const field = await recognizedFormula();
    edit("x+a");
    let finish!: (value: { latex: string }) => void;
    vi.mocked(recognizeFormula).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await act(async () => { fireEvent.click(button("识别公式")); });
    expect(field).not.toHaveAttribute("readonly");
    edit("x+b");
    await act(async () => { finish({ latex: "late" }); });
    expect(field).toHaveValue("x+b");
    expect(field).toHaveAttribute("data-unsaved", "true");
    expect(localStorage.getItem(recentKey)).toBe('["x+y"]');
    vi.mocked(recognizeFormula).mockRejectedValueOnce(new Error("服务暂时不可用"));
    await act(async () => { fireEvent.click(button("识别公式")); });
    expect(screen.getByRole("alert")).toHaveTextContent("服务暂时不可用");
    expect(field).toHaveValue("x+b");
    expect(field).toHaveAttribute("data-unsaved", "true");
    vi.mocked(recognizeFormula).mockResolvedValueOnce({ latex: "x+c" });
    await act(async () => { fireEvent.click(button("识别公式")); });
    expect(field).toHaveValue("x+c");
    expect(field).not.toHaveAttribute("data-unsaved");
    expect(localStorage.getItem(recentKey)).toBe('["x+c","x+y"]');
  });

  it("never replaces an active input-method composition with a late result", async () => {
    const field = await recognizedFormula();
    let finish!: (value: { latex: string }) => void;
    vi.mocked(recognizeFormula).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(button("识别公式"));
    fireEvent.compositionStart(field);
    await act(async () => { finish({ latex: "late" }); });
    expect(field).toHaveValue("x+y");
    fireEvent.compositionEnd(field);
    edit("x+y+文字");
    expect(field).toHaveAttribute("data-unsaved", "true");
    expect(localStorage.getItem(recentKey)).toBe('["x+y"]');
  });

  it("asks before replacing a corrected formula via upload or paste and ignores stale approval", async () => {
    const field = await recognizedFormula();
    const ask = vi.fn().mockResolvedValue(false);
    vi.stubGlobal("confirm", ask);
    edit("x+manual");
    chooseImage("replacement.png");
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(field).toHaveValue("x+manual");
    expect(screen.getByText("initial.png")).toBeVisible();
    let approve!: (answer: boolean) => void;
    ask.mockReturnValueOnce(new Promise<boolean>(resolve => { approve = resolve; }));
    fireEvent.paste(window, { clipboardData: { items: [
      { type: "image/png", getAsFile: () => new File(["sample"], "pasted.png", { type: "image/png" }) },
    ] } });
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    edit("newer");
    await act(async () => { approve(true); });
    expect(field).toHaveValue("newer");
    expect(screen.getByText("initial.png")).toBeVisible();
    expect(button("识别公式")).toBeEnabled();
    ask.mockReturnValue(true);
    chooseImage("accepted.png");
    expect(await screen.findByText("accepted.png")).toBeVisible();
    expect(screen.queryByLabelText("LaTeX 源码")).toBeNull();
    expect(recognizeFormula).toHaveBeenCalledTimes(1);
  });

  it("clears the dirty marker only for the latest successful copy and never stores hand edits", async () => {
    userEvent.setup();
    let finish!: () => void;
    const copy = vi.spyOn(navigator.clipboard, "writeText")
      .mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
    const field = await recognizedFormula();
    edit("draft1");
    fireEvent.click(button("复制 LaTeX"));
    edit("draft2");
    await act(async () => { finish(); });
    expect(button("复制 LaTeX")).toBeEnabled();
    expect(field).toHaveAttribute("data-unsaved", "true");
    await act(async () => { fireEvent.click(button("复制 LaTeX")); });
    expect(screen.getByRole("alert")).toHaveTextContent("复制失败");
    expect(field).toHaveAttribute("data-unsaved", "true");
    await act(async () => { fireEvent.click(button("复制 $...$")); });
    expect(copy).toHaveBeenLastCalledWith("$draft2$");
    expect(field).not.toHaveAttribute("data-unsaved");
    edit("draft3");
    expect(field).toHaveAttribute("data-unsaved", "true");
    edit("x+y");
    expect(field).not.toHaveAttribute("data-unsaved");
    expect(localStorage.getItem(recentKey)).toBe('["x+y"]');
  });

  it("keeps history visible if clearing is cancelled or fails, and leaves the editor untouched on success", async () => {
    const field = await recognizedFormula();
    edit("corrected");
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const remove = vi.spyOn(localStorage, "removeItem").mockImplementationOnce(() => { throw new Error("unavailable"); });
    await act(async () => { fireEvent.click(button("清空记录")); });
    expect(ask).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalled();
    expect(button("x+y")).toBeVisible();
    await act(async () => { fireEvent.click(button("清空记录")); });
    expect(screen.getByRole("alert")).toHaveTextContent("未能清空");
    expect(button("x+y")).toBeVisible();
    expect(localStorage.getItem(recentKey)).toBe('["x+y"]');
    await act(async () => { fireEvent.click(button("清空记录")); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByLabelText("最近识别的公式")).toBeNull();
    expect(localStorage.getItem(recentKey)).toBeNull();
    expect(field).toHaveValue("corrected");
    expect(field).toHaveAttribute("data-unsaved", "true");
  });

  it("warns when a recognition is only available for the current session", async () => {
    vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => { throw new Error("quota"); });
    const field = await recognizedFormula();
    expect(screen.getByRole("alert")).toHaveTextContent("未能保存最近记录");
    expect(field).toHaveValue("x+y");
    expect(button("x+y")).toBeVisible();
    expect(localStorage.getItem(recentKey)).toBeNull();
  });

  it("loads an image and renders the recognized LaTeX", async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeFormula).mockResolvedValue({ latex: "\\frac{a}{b}" });
    const { container } = render(<MemoryRouter><FormulaPage /></MemoryRouter>);

    expect(screen.getByRole("link", { name: "返回工具箱" })).toHaveAttribute("href", "/tools");

    const file = new File(["formula"], "fraction.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("选择公式图片"), file);
    expect(await screen.findByAltText("待识别的公式截图")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "识别公式" }));
    await waitFor(() => expect(recognizeFormula).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/png;base64,/)));
    expect(await screen.findByLabelText("LaTeX 源码")).toHaveValue("\\frac{a}{b}");
    expect(container.querySelector(".katex")).toBeInTheDocument();
    expect(container.querySelector(".katex .katex-base")).toBeInTheDocument();
    expect(container.querySelector(".katex .katex-strut")).toBeInTheDocument();
    expect(container.querySelector(".katex .base, .katex .strut, .katex .sizing")).toBeNull();
    await user.clear(screen.getByLabelText("LaTeX 源码"));
    await user.type(screen.getByLabelText("LaTeX 源码"), "x+1");
    expect(screen.getByLabelText("LaTeX 源码")).toHaveValue("x+1");
  });

  it("previews Finder drops locally and rejects large files before reading them", async () => {
    vi.mocked(isTauri).mockReturnValueOnce(true);
    const off = vi.fn();
    onDragDropEvent.mockResolvedValueOnce(off);
    vi.mocked(stat).mockResolvedValueOnce({ size: 8 * 1024 * 1024 + 1 } as Awaited<ReturnType<typeof stat>>)
      .mockResolvedValueOnce({ size: 3 } as Awaited<ReturnType<typeof stat>>);
    vi.mocked(readFile).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const page = render(<MemoryRouter><FormulaPage /></MemoryRouter>);
    const drop = (path: string) => act(() => onDragDropEvent.mock.calls[0][0]({ payload: { type: "drop", paths: [path] } }));
    drop("/test/large.jpg");
    expect(await screen.findByRole("alert")).toHaveTextContent("8 MB");
    expect(readFile).not.toHaveBeenCalled();
    drop("/test/equation.bmp");
    expect(await screen.findByText("equation.bmp")).toBeVisible();
    expect(readFile).toHaveBeenCalledWith("/test/equation.bmp");
    expect(recognizeFormula).not.toHaveBeenCalled();
    page.unmount();
    await waitFor(() => expect(off).toHaveBeenCalledOnce());
  });

  it("accepts an image pasted from the clipboard", async () => {
    render(<MemoryRouter><FormulaPage /></MemoryRouter>);
    const file = new File(["formula"], "clipboard.png", { type: "image/png" });

    fireEvent.paste(window, {
      clipboardData: {
        items: [{ type: "image/png", getAsFile: () => file }],
      },
    });

    expect(await screen.findByText("clipboard.png")).toBeInTheDocument();
    expect(screen.getByAltText("待识别的公式截图")).toBeInTheDocument();
  });

  it("uses the configured custom model for formula recognition", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({
      configured: true,
      provider: "custom",
      displayName: "ZGCA",
      baseUrl: "https://example.com/v1",
      model: "deepseek-latest",
    });
    render(<MemoryRouter><FormulaPage /></MemoryRouter>);

    expect(await screen.findByText("ZGCA · deepseek-latest")).toBeInTheDocument();
    vi.mocked(recognizeFormula).mockResolvedValue({ latex: "x^2" });
    fireEvent.change(screen.getByLabelText("选择公式图片"), { target: { files: [new File(["formula"], "formula.png", { type: "image/png" })] } });
    await screen.findByAltText("待识别的公式截图");
    fireEvent.click(screen.getByRole("button", { name: "识别公式" }));
    expect(await screen.findByLabelText("LaTeX 源码")).toHaveValue("x^2");
  });

  it("explains the vision requirement and links to settings without sending images", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: false, provider: "custom", displayName: "", baseUrl: "", model: "" });
    render(<MemoryRouter><FormulaPage /></MemoryRouter>);
    expect(await screen.findByRole("link", { name: "配置模型" })).toHaveAttribute("href", "/settings#ai");
    expect(screen.getByRole("button", { name: "识别公式" })).toHaveAccessibleDescription(/图片会发给已配置的 AI 服务，所选模型需支持图片输入/);
    expect(screen.getByRole("button", { name: "识别公式" })).toBeDisabled();
    expect(recognizeFormula).not.toHaveBeenCalled();
  });

  it("does not put a previous result under a newly selected image", async () => {
    let finish!: (value: { latex: string }) => void;
    vi.mocked(recognizeFormula).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter><FormulaPage /></MemoryRouter>);
    const choose = (name: string) => fireEvent.change(screen.getByLabelText("选择公式图片"), {
      target: { files: [new File([name], name, { type: "image/png" })] },
    });
    choose("first.png");
    await screen.findByText("first.png");
    fireEvent.click(screen.getByRole("button", { name: "识别公式" }));
    choose("second.png");
    await screen.findByText("second.png");
    await act(async () => finish({ latex: "x^2" }));
    expect(screen.queryByLabelText("LaTeX 源码")).toBeNull();
    expect(screen.getByRole("button", { name: "识别公式" })).toBeEnabled();
  });
});
