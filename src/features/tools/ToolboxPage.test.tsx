import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolboxPage } from "./ToolboxPage";

const renderToolbox = () => render(<MemoryRouter><ToolboxPage /></MemoryRouter>);

describe("ToolboxPage", () => {
  beforeEach(() => {
    const prefs = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => prefs.get(key) ?? null,
      setItem: (key: string, value: string) => prefs.set(key, value),
    });
  });
  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("links to every tool and explains access requirements", () => {
    renderToolbox();
    expect(screen.getByRole("heading", { name: "工具箱" })).toBeInTheDocument();
    const destinations = {
      翻译: "translation", 公式识别: "formula", 查词: "dictionary", 单词本: "vocabulary", 网速测量: "speed-test",
      文字识别: "ocr", 图片处理: "image", 文本处理: "text", Markdown: "markdown", "JSON 工具": "json",
      二维码: "qr", 颜色工具: "color", 时间转换: "time", "IP 纯净度": "ip",
    };
    for (const [name, id] of Object.entries(destinations)) {
      expect(screen.getByRole("link", { name: "打开" + name })).toHaveAttribute("href", "/tools/" + id);
    }
    expect(screen.getAllByRole("link")).toHaveLength(14);
    expect(screen.getByRole("link", { name: "打开单词本" })).toHaveAccessibleDescription(/仅在本机/);
    expect(screen.getByRole("link", { name: "打开翻译" })).toHaveAccessibleDescription(/有道或 AI/);
    expect(screen.getByRole("link", { name: "打开公式识别" })).toHaveAccessibleDescription(/需支持图片的 AI 模型/);
    expect(screen.getByRole("link", { name: "打开网速测量" })).toHaveAccessibleDescription(/消耗流量/);
    expect(screen.queryByText(/就绪/)).toBeNull();
  });

  it("combines keyboard search with category filters and can recover from empty results", () => {
    renderToolbox();
    fireEvent.keyDown(window, { key: "/" });
    const search = screen.getByRole("searchbox", { name: "搜索工具" });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: " oCr " } });
    expect(screen.getByRole("link")).toHaveAccessibleName("打开文字识别");
    fireEvent.keyDown(search, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "写作与开发" }));
    expect(screen.getAllByRole("link")).toHaveLength(3);
    fireEvent.change(search, { target: { value: "PDF" } });
    expect(screen.getByRole("link")).toHaveAccessibleName("打开文本处理");
    fireEvent.click(screen.getByRole("button", { name: "日常工具" }));
    expect(screen.getByText("没有匹配的工具")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "查看全部工具" }));
    expect(screen.getAllByRole("link")).toHaveLength(14);
    expect(search).toHaveFocus();
  });

  it("opens a unique search result on Enter after Chinese composition ends", async () => {
    render(<MemoryRouter><Routes>
      <Route path="/" element={<ToolboxPage />} />
      <Route path="/tools/ip" element={<h1>本机 IP 纯净度</h1>} />
    </Routes></MemoryRouter>);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "纯净度" } });
    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    expect(screen.getByRole("link")).toHaveAccessibleName("打开IP 纯净度");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "本机 IP 纯净度" })).toBeVisible();
  });

  it("keeps pinned tools once, in user order, across visits", () => {
    const page = renderToolbox();
    fireEvent.click(screen.getByRole("button", { name: "置顶颜色工具" }));
    fireEvent.click(screen.getByRole("button", { name: "置顶翻译" }));
    page.unmount();
    renderToolbox();
    const pinned = within(screen.getByRole("region", { name: "已置顶" }));
    expect(pinned.getAllByRole("link")[0]).toHaveAccessibleName("打开颜色工具");
    expect(screen.getAllByRole("link")).toHaveLength(14);
    fireEvent.click(pinned.getByRole("button", { name: "取消置顶翻译" }));
    expect(pinned.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "置顶翻译" })).toHaveAttribute("aria-pressed", "false");
  });

  it("stays usable without persistent preferences", () => {
    vi.stubGlobal("localStorage", undefined);
    renderToolbox();
    fireEvent.click(screen.getByRole("button", { name: "置顶查词" }));
    expect(screen.getByRole("alert")).toHaveTextContent("本次置顶仅在当前页面生效");
    expect(screen.getByRole("button", { name: "取消置顶查词" })).toHaveAttribute("aria-pressed", "true");
  });
});
