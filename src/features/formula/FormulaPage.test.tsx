import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

describe("FormulaPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAiServiceConfig).mockResolvedValue({
      configured: true,
      provider: "kimi",
      displayName: "Kimi",
      baseUrl: "https://api.moonshot.cn/v1",
      model: "kimi-k3",
    });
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
