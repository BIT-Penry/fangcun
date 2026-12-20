import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateColorPalettes, getAiServiceConfig } from "../../shared/aiService";
import { ColorPage } from "./LocalTools";
import { completePalette, exportColors, imagePalette, PALETTE_KEY, PRESETS } from "./palette";

vi.mock("../../shared/aiService", () => ({ generateColorPalettes: vi.fn(), getAiServiceConfig: vi.fn() }));

const setup = () => render(<MemoryRouter><ColorPage /></MemoryRouter>);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  const prefs = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => prefs.get(key) ?? null,
    setItem: (key: string, value: string) => prefs.set(key, value),
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetAllMocks(); });

describe("配色工作台", () => {
  it("keeps the picked color and exports the same series across charts and tables", async () => {
    const user = userEvent.setup();
    setup();
    change("HEX", "abc");
    click("用作配色主色");
    click("保留主色，换一组");
    expect(screen.getByLabelText("本文方法")).toHaveValue("#aabbcc");
    change("颜色数量", "6");
    click("柱状图");
    expect(screen.getByRole("img", { name: "准确率柱状图" })).toBeVisible();
    click("表格");
    expect(screen.getAllByRole("row")).toHaveLength(7);
    await user.click(screen.getByLabelText("灰度预览"));
    change("复制格式", "LaTeX");
    await user.click(screen.getByRole("button", { name: "复制配色" }));
    const output = await navigator.clipboard.readText();
    expect(output).toContain("\\definecolor{Ours}{HTML}{AABBCC}");
    expect(output.split("\n")).toHaveLength(6);
    click("取色与转换");
    expect(screen.getByLabelText("HEX")).toHaveValue("abc");
    expect(getAiServiceConfig).not.toHaveBeenCalled();
    expect(generateColorPalettes).not.toHaveBeenCalled();
  });

  it("applies suggestions only when selected and keeps the edited palette after errors", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, provider: "custom", model: "demo", baseUrl: "", displayName: "测试服务" });
    vi.mocked(generateColorPalettes).mockResolvedValueOnce([{ name: "湖光", colors: ["#113355", "#116688"] }])
      .mockRejectedValueOnce("请求失败");
    setup();
    click("智能配色");
    change("颜色数量", "2");
    click("AI 推荐");
    await screen.findByLabelText("配色需求");
    change("参考方式", "不参考");
    change("配色需求", "蓝色折线图");
    expect(generateColorPalettes).not.toHaveBeenCalled();
    click("生成三组 · 2 色");
    expect(generateColorPalettes).toHaveBeenCalledWith("蓝色折线图", 2, [], expect.any(Function));
    await screen.findByText("湖光");
    expect(screen.getByLabelText("本文方法")).toHaveValue("#b34527");
    click("湖光");
    change("参考方式", "参考整组");
    click("生成三组 · 2 色");
    await screen.findByText("请求失败");
    expect(generateColorPalettes).toHaveBeenLastCalledWith("蓝色折线图", 2, ["#113355", "#116688"], expect.any(Function));
    expect(screen.getByLabelText("本文方法")).toHaveValue("#113355");
  });

  it("lets users apply the first recommendation before the others arrive and keeps their edits", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: true, provider: "custom", model: "demo", baseUrl: "", displayName: "测试服务" });
    const rows = ["大地", "海洋", "暖土"].map((name, i) => ({
      name, colors: ["#007268", "#F4A26" + i, "#2A9D8F", "#E76F51", "#264653", "#E9C46A"],
    }));
    let finish!: () => void;
    vi.mocked(generateColorPalettes).mockImplementationOnce((_text, _count, _ref, preview) => {
      preview?.(rows.slice(0, 1));
      return new Promise(resolve => { finish = () => resolve(rows); });
    });
    setup();
    click("智能配色");
    click("青绿");
    change("颜色数量", "6");
    click("AI 推荐");
    await screen.findByLabelText("配色需求");
    change("配色需求", "我想要nature风格的配色");
    click("生成三组 · 6 色");
    expect(screen.getByRole("button", { name: "生成中 · 1/3" })).toBeDisabled();
    expect(screen.queryByText("暖土")).toBeNull();
    click("大地");
    expect(screen.getByLabelText("基线 A")).toHaveValue("#f4a260");
    change("基线 A", "#aaffee");
    const preview = vi.mocked(generateColorPalettes).mock.calls[0][3]!;
    act(() => preview(rows.slice(0, 2)));
    expect(screen.getByRole("button", { name: "海洋" })).toBeEnabled();
    finish();
    await screen.findByText("暖土");
    act(() => preview(rows.slice(0, 1)));
    expect(screen.getByText("暖土")).toBeVisible();
    expect(screen.getByLabelText("基线 A")).toHaveValue("#aaffee");
    expect(generateColorPalettes).toHaveBeenCalledTimes(1);
  });

  it("keeps the offline editor usable without a provider", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValue({ configured: false, provider: "custom", model: "", baseUrl: "", displayName: "" });
    setup();
    click("智能配色");
    click("AI 推荐");
    expect(await screen.findByText("设置智能服务")).toHaveAttribute("href", "/settings#ai");
    click("青绿");
    expect(screen.getByLabelText("本文方法")).toHaveValue("#007268");
    expect(generateColorPalettes).not.toHaveBeenCalled();
  });

  it("persists a snapshot on explicit save and never overwrites or deletes without confirmation", async () => {
    const { unmount } = setup();
    click("智能配色");
    change("色板名称", "实验一");
    click("保存色板");
    const original = localStorage.getItem(PALETTE_KEY);
    change("本文方法", "#153951");
    click("保存色板");
    expect(screen.getByRole("alert")).toHaveTextContent("同名");
    expect(localStorage.getItem(PALETTE_KEY)).toBe(original);
    unmount();
    setup();
    click("我的色板");
    click("实验一");
    expect(screen.getByLabelText("本文方法")).toHaveValue("#b34527");
    click("我的色板");
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await act(async () => { click("删除色板 实验一"); });
    expect(localStorage.getItem(PALETTE_KEY)).toBe(original);
    await act(async () => { click("删除色板 实验一"); });
    expect(localStorage.getItem(PALETTE_KEY)).toBe("[]");
  });

  it("leaves unreadable stored data intact", () => {
    localStorage.setItem(PALETTE_KEY, "{broken");
    setup();
    click("智能配色");
    change("色板名称", "实验");
    expect(screen.getByRole("button", { name: "保存色板" })).toBeDisabled();
    expect(localStorage.getItem(PALETTE_KEY)).toBe("{broken");
  });

  it("loads only supported images and does not send a file to AI", async () => {
    setup();
    click("图片取色");
    fireEvent.change(screen.getByLabelText("选择图片文件"), { target: { files: [new File(["x"], "untrusted.svg", { type: "image/svg+xml" })] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("仅支持 PNG"));
    expect(generateColorPalettes).not.toHaveBeenCalled();
  });

  it("extracts real colors by frequency and ignores transparent pixels", () => {
    expect(imagePalette(new Uint8ClampedArray([1, 2, 3, 0, 0, 255, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]), 4))
      .toEqual(["#FF0000", "#00FF00"]);
    expect(imagePalette(new Uint8ClampedArray([1, 2, 3, 0]), 2)).toEqual([]);
  });

  it("preserves colors and valid export syntax for all series counts", () => {
    for (const [i, p] of PRESETS.entries()) {
      for (let n = 2; n <= 8; n++) {
        const colors = completePalette([p.colors[0]], n, i, 1);
        expect(colors[0]).toBe(p.colors[0]);
        expect(new Set(colors).size).toBe(n);
      }
    }
    const pair = ["#ABCDEF", "#000000"];
    expect(exportColors(pair, "Matplotlib")).toBe("colors = ['#ABCDEF', '#000000']");
    expect(exportColors(pair, "HEX")).toBe("#ABCDEF, #000000");
    expect(exportColors(pair, "RGB")).toBe("rgb(171, 205, 239)\nrgb(0, 0, 0)");
  });
});
