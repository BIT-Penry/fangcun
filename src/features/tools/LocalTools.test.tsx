import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { ColorPage, JsonPage, MarkdownPage, TextPage, TimePage } from "./LocalTools";
import { dateFromTimestamp, formatJson, hexFromRgb, rgbFromHex } from "./localConversions";

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeTextFile: vi.fn() }));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("local tools", () => {
  it.each([
    ["原文", TextPage, "需要保留的原文"],
    ["JSON 原文", JsonPage, '{"n":9007199254740993}'],
  ] as const)("保护未复制的 %s 输入，清空和离开都允许取消", async (label, Page, text) => {
    const user = userEvent.setup();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<MemoryRouter><Page /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "载入示例" }));
    expect(document.querySelector('[data-unsaved="true"]')).toBeNull();
    const field = screen.getByLabelText(label);
    fireEvent.change(field, { target: { value: text } });
    await user.click(screen.getByRole("button", { name: "清空" }));
    await user.click(screen.getByRole("link", { name: "返回工具箱" }));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(field).toHaveValue(text);
    await user.click(screen.getByRole("button", { name: "复制结果" }));
    expect(document.querySelector('[data-unsaved="true"]')).toBeNull();
    if (label === "JSON 原文") {
      await user.click(screen.getByRole("button", { name: "压缩" }));
      expect(document.querySelector('[data-unsaved="true"]')).not.toBeNull();
    }
    fireEvent.change(field, { target: { value: text + "!" } });
    expect(document.querySelector('[data-unsaved="true"]')).not.toBeNull();
  });
  it("preserves the source while unwrapping PDF lines, keeping paragraphs and counting Chinese and English", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><TextPage /></MemoryRouter>);
    expect(screen.queryByText(/个汉字/)).toBeNull();
    const raw = "中文\n段落\n\nA   short\nparagraph";
    const input = screen.getByLabelText("原文");
    fireEvent.change(input, { target: { value: raw } });
    expect(screen.getByLabelText("处理结果")).toHaveValue("中文段落\n\nA short paragraph");
    expect(screen.getByText("4 个汉字")).toBeVisible();
    expect(screen.getByText("3 个英文单词")).toBeVisible();
    await user.click(screen.getByLabelText("合并 PDF 断行"));
    expect(screen.getByLabelText("处理结果")).toHaveValue("中文\n段落\n\nA short\nparagraph");
    await user.click(screen.getByLabelText("去除多余空格"));
    await user.click(screen.getByRole("button", { name: "复制结果" }));
    expect(await navigator.clipboard.readText()).toBe(raw);
    expect(input).toHaveValue(raw);
  });

  it("does not replace text written while clipboard access was pending", async () => {
    const user = userEvent.setup();
    let complete!: (value: string) => void;
    const read = new Promise<string>((resolve) => { complete = resolve; });
    vi.spyOn(navigator.clipboard, "readText").mockReturnValueOnce(read);
    render(<MemoryRouter><TextPage /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "粘贴" }));
    const source = screen.getByLabelText("原文");
    fireEvent.change(source, { target: { value: "已有输入" } });
    await act(async () => { complete("粘贴内容"); await read; });
    expect(source).toHaveValue("已有输入");
  });

  it("retains duplicate keys, escapes, spaces inside strings and exact numeric values", () => {
    const raw = String.raw`{"n":9007199254740993,"n":1.00e+42,"text":"a :  [] , \" b \\","array":[-0,{},[]]}`;
    const pretty = formatJson(raw, 2);
    expect(pretty.message).toBe("");
    expect(pretty.value).toContain('\n  "n": 9007199254740993,');
    expect(formatJson(pretty.value, 0).value).toBe(raw);
    expect(formatJson(" null ", 2).value).toBe("null");
    expect(formatJson("false", 4).value).toBe("false");
  });

  it("removes stale JSON output on malformed input and switches indentation without changing the source", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><JsonPage /></MemoryRouter>);
    const field = screen.getByLabelText("JSON 原文");
    fireEvent.change(field, { target: { value: '{ "a":  1 }' } });
    await user.click(screen.getByRole("button", { name: "4 空格" }));
    expect(screen.getByLabelText("JSON 结果")).toHaveValue('{\n    "a": 1\n}');
    await user.click(screen.getByRole("button", { name: "压缩" }));
    expect(screen.getByLabelText("JSON 结果")).toHaveValue('{"a":1}');
    expect(field).toHaveValue('{ "a":  1 }');
    fireEvent.change(field, { target: { value: '{"a": 1,}' } });
    expect(screen.getByRole("alert")).toHaveTextContent("JSON 语法有误");
    expect(screen.queryByLabelText("JSON 结果")).toBeNull();
    expect(screen.getByRole("button", { name: "复制结果" })).toBeDisabled();
  });

  it("renders Markdown, math and tables without embedding external images or raw HTML", async () => {
    const user = userEvent.setup();
    const { container } = render(<MemoryRouter><MarkdownPage /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "载入示例" }));
    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.getByRole("status")).not.toHaveAttribute("data-unsaved");
    expect(container.querySelector(".katex")).toBeInTheDocument();
    expect(container.querySelector(".katex .katex-base")).toBeInTheDocument();
    expect(container.querySelector(".katex .katex-sizing")).toBeInTheDocument();
    expect(container.querySelector(".katex .base, .katex .sizing")).toBeNull();
    fireEvent.change(screen.getByLabelText("Markdown"), { target: {
      value: "![封面](https://example.org/a.jpg)\n\n<img src='https://example.org/b.jpg'>",
    } });
    expect(await screen.findByText("[图片 · 封面]")).toBeVisible();
    expect(container.querySelector(".utility-preview img")).toBeNull();
  });

  it("does not save when the dialog was cancelled and retains the source on write failure", async () => {
    const user = userEvent.setup();
    vi.mocked(save).mockResolvedValueOnce(null).mockResolvedValueOnce("notes.md");
    vi.mocked(writeTextFile).mockRejectedValueOnce(new Error("failed"));
    render(<MemoryRouter><MarkdownPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Markdown"), { target: { value: "# 内容" } });
    const exportButton = screen.getByRole("button", { name: "另存为 .md" });
    await user.click(exportButton);
    expect(writeTextFile).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveAttribute("data-unsaved", "true");
    await user.click(exportButton);
    expect(await screen.findByRole("status")).toHaveTextContent("保存失败");
    expect(writeTextFile).toHaveBeenCalledWith("notes.md", "# 内容");
    expect(screen.getByLabelText("Markdown")).toHaveValue("# 内容");
  });

  it("removes the unsaved warning only for the content written to disk", async () => {
    const user = userEvent.setup();
    vi.mocked(save).mockResolvedValueOnce("notes.md");
    vi.mocked(writeTextFile).mockResolvedValueOnce(undefined);
    render(<MemoryRouter><MarkdownPage /></MemoryRouter>);
    const input = screen.getByLabelText("Markdown");
    fireEvent.change(input, { target: { value: "# 内容" } });
    await user.click(screen.getByRole("button", { name: "另存为 .md" }));
    expect(await screen.findByText("已保存 Markdown 文件")).not.toHaveAttribute("data-unsaved");
    fireEvent.change(input, { target: { value: "# 修改" } });
    expect(screen.getByRole("status")).toHaveAttribute("data-unsaved", "true");
  });

  it("keeps the Markdown draft when leaving or clearing is cancelled", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<MemoryRouter initialEntries={["/tools/markdown"]}><Routes>
      <Route path="/tools/markdown" element={<MarkdownPage />} />
      <Route path="/tools" element={<div>工具箱</div>} />
    </Routes></MemoryRouter>);
    const source = screen.getByLabelText("Markdown");
    fireEvent.change(source, { target: { value: "# 草稿" } });
    await user.click(screen.getByRole("link", { name: "返回工具箱" }));
    expect(screen.getByLabelText("Markdown")).toHaveValue("# 草稿");
    await user.click(screen.getByRole("button", { name: "清空" }));
    expect(source).toHaveValue("# 草稿");
    await user.click(screen.getByRole("button", { name: "清空" }));
    expect(source).toHaveValue("");
    expect(screen.getByRole("status")).not.toHaveAttribute("data-unsaved");
    await user.click(screen.getByRole("link", { name: "返回工具箱" }));
    expect(await screen.findByText("工具箱")).toBeVisible();
  });

  it("accepts zero, negative, decimal and millisecond timestamps, rejecting unsupported precision and overflow", () => {
    expect(dateFromTimestamp("0", "auto")?.getTime()).toBe(0);
    expect(dateFromTimestamp("-1.234", "seconds")?.getTime()).toBe(-1234);
    expect(dateFromTimestamp("1700000000001", "auto")?.getTime()).toBe(1700000000001);
    expect(dateFromTimestamp("0.1", "milliseconds")).toBeNull();
    expect(dateFromTimestamp("1.2345", "seconds")).toBeNull();
    expect(dateFromTimestamp("99999999999999999", "auto")).toBeNull();
  });

  it("converts local dates in either direction independently from the destination timezone", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><TimePage /></MemoryRouter>);
    const input = screen.getByLabelText("Unix 时间戳");
    fireEvent.change(input, { target: { value: "0" } });
    expect(screen.getByLabelText("输入单位")).toHaveDisplayValue("自动 · 秒");
    expect(screen.getByText("1970-01-01T00:00:00.000Z")).toBeVisible();
    await user.selectOptions(screen.getByLabelText("目标时区"), "Asia/Shanghai");
    expect(screen.getByText(/08:00:00/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "复制目标时间" }));
    expect(await navigator.clipboard.readText()).toContain("1970/01/01 08:00:00");
    const iso = "2023-07-18T17:19:45.321";
    fireEvent.change(screen.getByLabelText("本机时间"), { target: { value: iso } });
    expect(input).toHaveValue(String(new Date(iso).getTime()));
    expect(screen.getByLabelText("输入单位")).toHaveDisplayValue("自动 · 毫秒");
    fireEvent.change(input, { target: { value: "?" } });
    expect(screen.getByRole("alert")).toHaveTextContent("时间戳无效");
    expect(screen.getByRole("button", { name: "复制 UTC" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "复制目标时间" })).toBeDisabled();
  });

  it("parses short and long HEX and CSS RGB notation, rejecting malformed colors", () => {
    expect(rgbFromHex("#abc")).toBe("170, 187, 204");
    expect(rgbFromHex("000000")).toBe("0, 0, 0");
    expect(rgbFromHex("#aaff")).toBeNull();
    expect(hexFromRgb("255 0 1")).toBe("#FF0001");
    expect(hexFromRgb("rgb( 10, 12, 16 )")).toBe("#0A0C10");
    expect(hexFromRgb("-1,0,255")).toBeNull();
    expect(hexFromRgb("0,0,256")).toBeNull();
  });

  it("synchronizes both color fields and prevents stale copies while input is invalid", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><ColorPage /></MemoryRouter>);
    const hex = screen.getByLabelText("HEX");
    const rgb = screen.getByLabelText("RGB");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(hex, { target: { value: "#xx" } });
    expect(hex).toHaveAccessibleDescription(/3 位或 6 位/);
    fireEvent.change(hex, { target: { value: "#abc" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rgb).toHaveValue("170, 187, 204");
    fireEvent.change(rgb, { target: { value: "255, 254, 256" } });
    expect(rgb).toHaveAccessibleDescription(/0 到 255/);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: "复制 HEX" })).toBeDisabled();
    fireEvent.change(rgb, { target: { value: "255, 254, 253" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(hex).toHaveValue("#FFFEFD");
    await user.click(screen.getByRole("button", { name: "复制 RGB" }));
    expect(await navigator.clipboard.readText()).toBe("rgb(255, 254, 253)");
  });

  it("uses native sampling when available and leaves the existing color intact on cancellation", async () => {
    const user = userEvent.setup();
    const open = vi.fn().mockResolvedValueOnce({ sRGBHex: "#123abc" }).mockRejectedValueOnce(new DOMException("cancel", "AbortError"));
    vi.stubGlobal("EyeDropper", class { open = open; });
    render(<MemoryRouter><ColorPage /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "屏幕取色" }));
    await user.click(screen.getByRole("button", { name: "屏幕取色" }));
    await waitFor(() => expect(screen.getByLabelText("HEX")).toHaveValue("#123ABC"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
