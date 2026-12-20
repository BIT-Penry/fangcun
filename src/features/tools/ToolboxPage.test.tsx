import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolboxPage } from "./ToolboxPage";
import { PinnedTools } from "../home/HomeLayout";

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
      二维码: "qr", 颜色工具: "color", 时间转换: "time", "IP 纯净度": "ip", 额度重置提醒: "reset-alerts",
    };
    for (const [name, id] of Object.entries(destinations)) {
      expect(screen.getByRole("link", { name: "打开" + name })).toHaveAttribute("href", "/tools/" + id);
    }
    expect(screen.getAllByRole("link")).toHaveLength(15);
    expect(screen.getByRole("link", { name: "打开额度重置提醒" })).toHaveAccessibleDescription(/联网 · AI 哨兵/);
    expect(screen.getByRole("link", { name: "打开单词本" })).toHaveAccessibleDescription(/仅在本机/);
    expect(screen.getByRole("link", { name: "打开翻译" })).toHaveAccessibleDescription(/有道或 AI/);
    expect(screen.getByRole("link", { name: "打开公式识别" })).toHaveAccessibleDescription(/需支持图片的 AI 模型/);
    expect(screen.getByRole("link", { name: "打开网速测量" })).toHaveAccessibleDescription(/消耗流量/);
    expect(screen.queryByText(/就绪/)).toBeNull();
  });

  it("finds reset alerts by provider or reset card", () => {
    renderToolbox();
    fireEvent.click(screen.getByRole("button", { name: "写作与开发" }));
    const search = screen.getByRole("searchbox");
    for (const value of ["Codex", "gemini", "Claude", "Antigravity", "重置卡"]) {
      fireEvent.change(search, { target: { value } });
      expect(screen.getByRole("link")).toHaveAccessibleName("打开额度重置提醒");
    }
  });

  it("labels Windows extraction as a system workflow and lets users find it by 取字", () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    try {
      renderToolbox();
      const link = screen.getByRole("link", { name: "打开文字识别" });
      expect(within(link).getByText("系统提取")).toBeVisible();
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "取字" } });
      expect(screen.getByRole("link")).toHaveAttribute("href", "/tools/ocr");
    } finally { platform.mockRestore(); }
  });

  it("features reset alerts once alongside translation and formula until a tool is pinned or filtered", () => {
    renderToolbox();
    const featured = () => screen.queryByRole("region", { name: "推荐工具" });
    const destinations = within(featured()!).getAllByRole("link").map(link => link.getAttribute("href"));
    expect(destinations).toEqual(["/tools/translation", "/tools/formula", "/tools/reset-alerts"]);
    fireEvent.click(screen.getByRole("button", { name: "置顶额度重置提醒" }));
    expect(featured()).toBeNull();
    expect(screen.getByRole("region", { name: "已置顶" })).toContainElement(screen.getByRole("link", { name: "打开额度重置提醒" }));
    fireEvent.click(screen.getByRole("button", { name: "取消置顶额度重置提醒" }));
    expect(featured()).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Codex" } });
    expect(featured()).toBeNull();
    expect(screen.getByRole("link")).toHaveAccessibleName("打开额度重置提醒");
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
    expect(screen.getAllByRole("link")).toHaveLength(4);
    fireEvent.change(search, { target: { value: "PDF" } });
    expect(screen.getByRole("link")).toHaveAccessibleName("打开文本处理");
    fireEvent.click(screen.getByRole("button", { name: "日常工具" }));
    expect(screen.getByText("没有匹配的工具")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "查看全部工具" }));
    expect(screen.getAllByRole("link")).toHaveLength(15);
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
    expect(screen.getAllByRole("link")).toHaveLength(15);
    fireEvent.click(pinned.getByRole("button", { name: "取消置顶翻译" }));
    expect(pinned.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "置顶翻译" })).toHaveAttribute("aria-pressed", "false");
  });

  it("置顶和取消置顶后，键盘焦点跟随原工具进出置顶区", async () => {
    const user = userEvent.setup();
    renderToolbox();
    screen.getByRole("button", { name: "置顶翻译" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "取消置顶翻译" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "置顶翻译" })).toHaveFocus();
  });

  it("首页可直达全部置顶，不受工具箱上次筛选影响，也不会覆盖筛选", async () => {
    localStorage.setItem("fangcun:tools:pinned", JSON.stringify(["qr", "time", "formula", "dictionary", "translation"]));
    sessionStorage.setItem("fangcun:tools:category", JSON.stringify("阅读与语言"));
    sessionStorage.setItem("fangcun:tools:search", JSON.stringify("查词"));
    render(<MemoryRouter><Routes>
      <Route path="/" element={<PinnedTools />} />
      <Route path="/tools" element={<ToolboxPage />} />
    </Routes></MemoryRouter>);
    fireEvent.click(screen.getByRole("link", { name: "全部置顶（5）" }));
    expect(within(screen.getByRole("region", { name: "已置顶" })).getAllByRole("link")).toHaveLength(5);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(sessionStorage.getItem("fangcun:tools:search")).toBe(JSON.stringify("查词"));
    expect(sessionStorage.getItem("fangcun:tools:category")).toBe(JSON.stringify("阅读与语言"));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "二维码" } });
    expect(screen.getByRole("link")).toHaveAccessibleName("打开二维码");
  });

  it("stays usable without persistent preferences", () => {
    vi.stubGlobal("localStorage", undefined);
    renderToolbox();
    fireEvent.click(screen.getByRole("button", { name: "置顶查词" }));
    expect(screen.getByRole("alert")).toHaveTextContent("本次置顶仅在当前页面生效");
    expect(screen.getByRole("button", { name: "取消置顶查词" })).toHaveAttribute("aria-pressed", "true");
  });
});
