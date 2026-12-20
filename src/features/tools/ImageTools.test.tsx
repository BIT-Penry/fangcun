import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { readFile, stat, writeFile } from "@tauri-apps/plugin-fs";
import { hasDraft } from "../../app/useDraftGuard";
import { ImagePage, OcrPage, QrPage } from "./ImageTools";

const onDragDropEvent = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(), stat: vi.fn(), writeFile: vi.fn() }));

const bytes = new Uint8Array([1, 2, 3, 4]);
const png = "data:image/png;base64,AQIDBA==";
const source = () => new File([bytes], "示例.png", { type: "image/png" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const choose = (file = source()) => fireEvent.change(screen.getByLabelText("选择图片文件"), { target: { files: [file] } });

beforeEach(() => {
  vi.stubGlobal("Image", class {
    naturalWidth = 800;
    naturalHeight = 400;
    decode = async () => {};
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("文字识别", () => {
  async function startWindowsOcr() {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const user = userEvent.setup();
    let finish!: (value: string | null) => void;
    let fail!: (reason: string) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise<string | null>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    }));
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "校对文字" });
    const pick = button("选择图片识别");
    await user.paste("手动修正内容\n下段");
    await user.click(pick);
    field.focus();
    field.setSelectionRange(3, 3);
    return { field, pick, finish, fail, user };
  }

  it("识别结果追加时，继续在原来的段落输入，不跳到识别结果之后", async () => {
    const { field, finish, user } = await startWindowsOcr();
    await user.keyboard("A");
    await act(async () => finish("追加结果"));
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(4);
    expect(field.selectionEnd).toBe(4);
    await user.keyboard("B");
    expect(field).toHaveValue("手动修AB正内容\n下段\n追加结果");
  });

  it("保留反向选区和滚动位置，不抢走其他控件的焦点", async () => {
    const { field, finish } = await startWindowsOcr();
    field.setSelectionRange(1, 4, "backward");
    field.scrollTop = 130;
    field.scrollLeft = 20;
    const copy = button("复制文字");
    copy.focus();
    await act(async () => finish("末段"));
    expect(copy).toHaveFocus();
    expect(field).toHaveValue("手动修正内容\n下段\n末段");
    expect(field.selectionStart).toBe(1);
    expect(field.selectionEnd).toBe(4);
    expect(field.selectionDirection).toBe("backward");
    expect(field.scrollTop).toBe(130);
    expect(field.scrollLeft).toBe(20);
  });

  it("中文组词中暂存识别结果，等最终输入落入原段后只追加一次", async () => {
    const { field, pick, finish, user } = await startWindowsOcr();
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "手动修gai正内容\n下段" } });
    await act(async () => finish("末段"));
    expect(field).toHaveValue("手动修gai正内容\n下段");
    expect(button("等待输入完成…")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("输入完成后会追加识别结果");
    expect(pick).toBeDisabled();
    await user.click(pick);
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.compositionEnd(field, { data: "改" });
    fireEvent.change(field, { target: { value: "手动修改正内容\n下段" } });
    field.setSelectionRange(4, 4);
    await waitFor(() => expect(field).toHaveValue("手动修改正内容\n下段\n末段"));
    expect(pick).toBeEnabled();
    expect(field.selectionStart).toBe(4);
    expect(field.selectionEnd).toBe(4);
  });

  it("识别恰好在组词结束和最终输入之间返回，连续组词也不丢字", async () => {
    const { field, pick, finish } = await startWindowsOcr();
    vi.useFakeTimers();
    try {
      fireEvent.compositionStart(field);
      fireEvent.compositionEnd(field, { data: "改" });
      await act(async () => finish("新段落"));
      fireEvent.change(field, { target: { value: "手动修改" } });
      fireEvent.compositionStart(field);
      act(() => { vi.runOnlyPendingTimers(); });
      expect(field).toHaveValue("手动修改");
      expect(pick).toBeDisabled();
      fireEvent.compositionEnd(field, { data: "完" });
      fireEvent.change(field, { target: { value: "手动修改完" } });
      act(() => { vi.runOnlyPendingTimers(); });
      expect(field).toHaveValue("手动修改完\n新段落");
      expect(pick).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["取消", "报错"])("%s不改变校对中的焦点和光标，可再次选择图片", async mode => {
    const { field, pick, finish, fail } = await startWindowsOcr();
    await act(async () => mode === "取消" ? finish(null) : fail("识别超时"));
    expect(field).toHaveFocus();
    expect(field).toHaveValue("手动修正内容\n下段");
    expect(field.selectionStart).toBe(3);
    expect(field.selectionEnd).toBe(3);
    expect(pick).toBeEnabled();
    if (mode === "报错") expect(screen.getByRole("alert")).toHaveTextContent("识别超时");
    else expect(screen.queryByRole("alert")).toBeNull();
  });

  it("只在明确点选后调用本机 PowerToys，保留等待期间输入的内容，不改剪贴板", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    const read = vi.spyOn(navigator.clipboard, "readText");
    const fetch = vi.spyOn(window, "fetch");
    let finish!: (value: string) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    const field = screen.getByLabelText("校对文字");
    const pick = button("选择图片识别");
    expect(pick).toHaveAccessibleDescription(/本机.*PowerToys.*追加/);
    await user.paste("草稿");
    expect(invoke).not.toHaveBeenCalled();
    await user.click(pick);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("pick_powertoys_ocr");
    expect(pick).toBeDisabled();
    fireEvent.change(field, { target: { value: "校对中的新内容" } });
    await act(async () => finish("方寸\r\nFangcun\r\n"));
    expect(field).toHaveValue("校对中的新内容\n方寸\nFangcun");
    expect(field).toHaveAttribute("data-unsaved", "true");
    expect(pick).toBeEnabled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("选择取消、未安装和无文字均可直接重试，原稿与已合并的断行不丢失", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValueOnce(null).mockRejectedValueOnce("未找到可用的 PowerToys")
      .mockResolvedValueOnce(" \r\n").mockResolvedValueOnce("新文字");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    const field = screen.getByLabelText("校对文字");
    await user.paste("第一\n段");
    await user.click(button("合并断行"));
    const pick = button("选择图片识别");
    await user.click(pick);
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(pick);
    expect(screen.getByRole("alert")).toHaveTextContent("未找到可用的 PowerToys");
    await user.click(pick);
    expect(screen.getByRole("alert")).toHaveTextContent("未识别到文字");
    expect(field).toHaveValue("第一段");
    await user.click(button("恢复断行"));
    await user.click(pick);
    expect(field).toHaveValue("第一\n段\n新文字");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("其他系统仍只提供原来的识别引擎", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    expect(screen.queryByText(/PowerToys/)).toBeNull();
    expect(screen.getByLabelText("选择图片文件")).toBeInTheDocument();
  });

  it("explains Windows system extraction and edits explicitly pasted text without reading the clipboard or uploading images", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const user = userEvent.setup();
    const readText = vi.spyOn(navigator.clipboard, "readText");
    const fetch = vi.spyOn(window, "fetch");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    expect(screen.getByText(/未内置 OCR/)).toBeVisible();
    expect(screen.getByText("Win + Shift + T")).toBeVisible();
    expect(screen.queryByLabelText("选择图片文件")).toBeNull();
    const field = screen.getByRole("textbox", { name: "校对文字" });
    expect(field).toHaveFocus();
    expect(button("合并断行")).toBeDisabled();
    expect(button("复制文字")).toBeDisabled();
    await user.paste("方寸\n之间\n\nLocal\nfirst");
    expect(field).toHaveAttribute("data-unsaved", "true");
    await user.click(button("合并断行"));
    expect(field).toHaveValue("方寸之间\n\nLocal first");
    await user.click(button("恢复断行"));
    expect(field).toHaveValue("方寸\n之间\n\nLocal\nfirst");
    await user.click(button("复制文字"));
    expect(field).not.toHaveAttribute("data-unsaved");
    expect(readText).not.toHaveBeenCalled();
    expect(await navigator.clipboard.readText()).toBe("方寸\n之间\n\nLocal\nfirst");
    expect(fetch).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps Windows edits when the clipboard contains an image or a previous copy is still pending", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const user = userEvent.setup();
    let finish!: () => void;
    vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    const field = screen.getByLabelText("校对文字");
    await user.paste("原文");
    await user.click(button("复制文字"));
    fireEvent.change(field, { target: { value: "修订稿" } });
    await act(async () => finish());
    expect(field).toHaveAttribute("data-unsaved", "true");
    expect(button("复制文字")).toBeEnabled();
    fireEvent.paste(field, { clipboardData: { getData: () => "", files: [source()] } });
    expect(screen.getByRole("status")).toHaveTextContent("请先在截图工具中复制文字");
    expect(field).toHaveValue("修订稿");
    await user.click(screen.getByText("快捷键无效或无法识别？"));
    expect(screen.getByText(/复制所有文本/)).toBeVisible();
    expect(screen.getByText(/OCR 组件/)).toBeVisible();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.click(screen.getByRole("link", { name: "返回工具箱" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(field).toHaveValue("修订稿");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("accepts explicit paste from Windows help and buttons, retaining edits and normal selection behavior", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const user = userEvent.setup();
    const read = vi.spyOn(navigator.clipboard, "readText");
    const fetch = vi.spyOn(window, "fetch");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    const field = screen.getByLabelText("校对文字");
    await user.click(screen.getByText("快捷键无效或无法识别？"));
    await user.paste("第一行");
    expect(field).toHaveValue("第一行");
    expect(field).toHaveFocus();
    await user.click(button("复制文字"));
    await user.paste("第二行\r\n第三行");
    expect(field).toHaveValue("第一行\n第二行\n第三行");
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("data-unsaved", "true");
    await user.paste("。");
    expect(field).toHaveValue("第一行\n第二行\n第三行。");
    (field as HTMLTextAreaElement).setSelectionRange(0, 3);
    await user.paste("标题");
    expect(field).toHaveValue("标题\n第二行\n第三行。");
    await user.click(screen.getByText("快捷键无效或无法识别？"));
    fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => "", files: [source()] } });
    expect(screen.getByRole("status")).toHaveTextContent("请先在截图工具中复制文字");
    expect(field).toHaveValue("标题\n第二行\n第三行。");
    fireEvent.paste(document.body, { clipboardData: { getData: () => "其他区域" } });
    expect(field).toHaveValue("标题\n第二行\n第三行。");
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("extracts raw image bytes locally and copies the user's corrected text", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValueOnce("方寸 OCR");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    expect(button("复制文字")).toBeDisabled();
    choose();
    const result = await screen.findByDisplayValue("方寸 OCR");
    expect(result).not.toHaveAttribute("data-unsaved");
    expect(invoke).toHaveBeenCalledWith("recognize_text", bytes);
    await user.type(result, " 识别");
    expect(result).toHaveAttribute("data-unsaved", "true");
    await user.click(button("复制文字"));
    expect(await navigator.clipboard.readText()).toBe("方寸 OCR 识别");
    expect(result).not.toHaveAttribute("data-unsaved");
    await user.click(button("移除"));
    expect(result).not.toBeInTheDocument();
    expect(button("复制文字")).toBeDisabled();
  });

  it("protects an un-copied correction on return, removal, pasted images, file selection and drag replacement", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.mocked(invoke).mockResolvedValueOnce("识别原文").mockResolvedValueOnce("新识别结果");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    const result = await screen.findByDisplayValue("识别原文");
    const next = new File([bytes], "下一张.png", { type: "image/png" });
    fireEvent.change(result, { target: { value: "手动校对稿" } });
    expect(result).toHaveAttribute("data-unsaved", "true");
    fireEvent.click(screen.getByRole("link", { name: "返回工具箱" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    fireEvent.click(button("移除"));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("移除图片"));
    fireEvent.paste(window, { clipboardData: { items: [{ type: next.type, getAsFile: () => next }] } });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
    choose(next);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(4));
    fireEvent.drop(button("更换图片"), { dataTransfer: { files: [next] } });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(5));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("更换图片"));
    expect(result).toHaveValue("手动校对稿");
    expect(screen.getByText("示例.png")).toBeVisible();
    expect(invoke).toHaveBeenCalledOnce();
    confirm.mockReturnValueOnce(true);
    choose(next);
    expect(await screen.findByDisplayValue("新识别结果")).not.toHaveAttribute("data-unsaved");
    expect(screen.getByText("下一张.png")).toBeVisible();
    fireEvent.click(button("移除"));
    await waitFor(() => expect(screen.queryByText("下一张.png")).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(6);
  });

  it("keeps corrections when copying fails, succeeds late, or the native confirmation targets an earlier edit", async () => {
    const user = userEvent.setup();
    let copied!: () => void;
    let approve!: (allow: boolean) => void;
    const confirm = vi.spyOn(window, "confirm").mockImplementationOnce(() =>
      new Promise<boolean>(resolve => { approve = resolve; }) as unknown as boolean).mockReturnValue(true);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"))
      .mockReturnValueOnce(new Promise(resolve => { copied = resolve; }));
    vi.mocked(invoke).mockResolvedValueOnce("识别原文");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    const result = await screen.findByDisplayValue("识别原文");
    fireEvent.change(result, { target: { value: "校对稿" } });
    await user.click(button("复制文字"));
    expect(screen.getByRole("alert")).toHaveTextContent("复制失败");
    expect(result).toHaveAttribute("data-unsaved", "true");
    await user.click(button("复制文字"));
    fireEvent.change(result, { target: { value: "修订稿" } });
    await act(async () => copied());
    expect(result).toHaveAttribute("data-unsaved", "true");
    await user.click(button("移除"));
    expect(confirm).toHaveBeenCalledOnce();
    fireEvent.change(result, { target: { value: "修订稿第二版" } });
    await act(async () => approve(true));
    expect(result).toHaveValue("修订稿第二版");
    expect(result).toHaveAttribute("data-unsaved", "true");
    await user.click(button("移除"));
    expect(result).not.toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("ignores a pending replacement after an edit, including during image decoding and the confirmation sheet", async () => {
    let decoded!: () => void;
    let approve!: (allow: boolean) => void;
    const confirm = vi.spyOn(window, "confirm").mockImplementation(() =>
      new Promise<boolean>(resolve => { approve = resolve; }) as unknown as boolean);
    vi.mocked(invoke).mockResolvedValueOnce("识别原文");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    const result = await screen.findByDisplayValue("识别原文");
    const decode = vi.fn().mockReturnValueOnce(new Promise<void>(resolve => { decoded = resolve; }))
      .mockResolvedValue(undefined);
    vi.stubGlobal("Image", class { naturalWidth = 500; naturalHeight = 400; decode = decode; });
    choose();
    await waitFor(() => expect(decode).toHaveBeenCalledOnce());
    fireEvent.change(result, { target: { value: "校对稿" } });
    await act(async () => decoded());
    expect(confirm).not.toHaveBeenCalled();
    expect(result).toHaveValue("校对稿");
    choose();
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    fireEvent.change(result, { target: { value: "继续编辑" } });
    await act(async () => approve(true));
    expect(result).toHaveValue("继续编辑");
    expect(invoke).toHaveBeenCalledOnce();
    fireEvent.change(result, { target: { value: "识别原文" } });
    expect(result).not.toHaveAttribute("data-unsaved");
  });

  it("asks before retry, retains edits on another failure and never applies a stale retry to newer corrections", async () => {
    const user = userEvent.setup();
    let finish!: (text: string) => void;
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    vi.mocked(invoke).mockRejectedValueOnce("无法识别").mockRejectedValueOnce("识别再次失败")
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce("新识别结果");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    await screen.findByText("无法识别");
    const result = screen.getByLabelText("识别结果");
    fireEvent.change(result, { target: { value: "人工录入" } });
    await user.click(button("重试"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("重新识别"));
    expect(invoke).toHaveBeenCalledOnce();
    await user.click(button("重试"));
    expect(await screen.findByRole("alert")).toHaveTextContent("识别再次失败");
    expect(result).toHaveValue("人工录入");
    expect(result).toHaveAttribute("data-unsaved", "true");
    await user.click(button("重试"));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(result).not.toHaveAttribute("readonly");
    fireEvent.change(result, { target: { value: "人工录入，继续校对" } });
    await act(async () => finish("过时结果"));
    expect(result).toHaveValue("人工录入，继续校对");
    expect(result).toHaveAttribute("data-unsaved", "true");
    await user.click(button("重试"));
    expect(await screen.findByDisplayValue("新识别结果")).not.toHaveAttribute("data-unsaved");
  });

  it("rejects unsupported formats, empty images and malformed input before recognition", async () => {
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose(new File(["text"], "test.svg", { type: "image/svg+xml" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("仅支持 PNG");
    choose(new File([], "empty.jpg", { type: "image/jpeg" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("图片为空");
    vi.stubGlobal("Image", class { decode = async () => { throw new Error(); }; });
    choose();
    expect(await screen.findByRole("alert")).toHaveTextContent("无法解析图片");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("checks the size of a Finder drop before opening the file and detaches its listener", async () => {
    const stop = vi.fn();
    vi.mocked(isTauri).mockReturnValueOnce(true);
    onDragDropEvent.mockResolvedValueOnce(stop);
    vi.mocked(stat).mockResolvedValueOnce({ size: 16 * 1024 * 1024 + 1 } as Awaited<ReturnType<typeof stat>>)
      .mockResolvedValueOnce({ size: 4 } as Awaited<ReturnType<typeof stat>>);
    vi.mocked(readFile).mockResolvedValueOnce(bytes);
    vi.mocked(invoke).mockResolvedValueOnce("示例文本");
    const page = render(<MemoryRouter><OcrPage /></MemoryRouter>);
    const drop = (name: string) => act(() => onDragDropEvent.mock.calls[0][0]({ payload: { type: "drop", paths: [name] } }));
    drop("/test/large.png");
    expect(await screen.findByRole("alert")).toHaveTextContent("16 MB");
    expect(readFile).not.toHaveBeenCalled();
    drop("/test/normal.jpg");
    expect(await screen.findByDisplayValue("示例文本")).toBeVisible();
    expect(readFile).toHaveBeenCalledWith("/test/normal.jpg");
    page.unmount();
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });

  it("validates a Finder replacement before asking and restores the same draft on cancellation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.mocked(isTauri).mockReturnValueOnce(true);
    onDragDropEvent.mockResolvedValueOnce(vi.fn());
    vi.mocked(stat).mockResolvedValueOnce({ size: 0 } as Awaited<ReturnType<typeof stat>>)
      .mockResolvedValueOnce({ size: bytes.length } as Awaited<ReturnType<typeof stat>>);
    vi.mocked(readFile).mockResolvedValueOnce(bytes);
    vi.mocked(invoke).mockResolvedValueOnce("原始识别结果");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    const result = await screen.findByDisplayValue("原始识别结果");
    fireEvent.change(result, { target: { value: "手动修订" } });
    expect(screen.getByText("校对内容尚未复制")).toBeVisible();
    const drop = (name: string) => act(() => onDragDropEvent.mock.calls[0][0]({ payload: { type: "drop", paths: [name] } }));
    drop("/test/empty.png");
    expect(await screen.findByRole("alert")).toHaveTextContent("图片为空");
    expect(confirm).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
    drop("/test/next.png");
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(result).toBeInTheDocument();
    expect(result).toHaveValue("手动修订");
    expect(result).toHaveAttribute("data-unsaved", "true");
    expect(screen.getByText("示例.png")).toBeVisible();
    expect(invoke).toHaveBeenCalledOnce();
    expect(onDragDropEvent).toHaveBeenCalledOnce();
  });

  it("does not retry after the user edits the draft while a retry decision is pending", async () => {
    let approve!: (allow: boolean) => void;
    const confirm = vi.spyOn(window, "confirm").mockImplementationOnce(() =>
      new Promise<boolean>(resolve => { approve = resolve; }) as unknown as boolean);
    vi.mocked(invoke).mockRejectedValueOnce("无法识别");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    await screen.findByText("无法识别");
    const result = screen.getByLabelText("识别结果");
    fireEvent.change(result, { target: { value: "第一稿" } });
    fireEvent.click(button("重试"));
    expect(confirm).toHaveBeenCalledOnce();
    fireEvent.change(result, { target: { value: "第二稿" } });
    await act(async () => approve(true));
    expect(invoke).toHaveBeenCalledOnce();
    expect(result).toHaveValue("第二稿");
    expect(result).toHaveAttribute("data-unsaved", "true");
    expect(button("重试")).toBeEnabled();
  });

  it("ignores a delayed result when a new image is pasted and supports retry", async () => {
    let finish!: (text: string) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockRejectedValueOnce("未识别到文字").mockResolvedValueOnce("第二张图片");
    render(<MemoryRouter><OcrPage /></MemoryRouter>);
    choose();
    await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    fireEvent.paste(window, { clipboardData: { items: [{ type: "image/png", getAsFile: source }] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("未识别到文字");
    fireEvent.click(button("重试"));
    expect(await screen.findByDisplayValue("第二张图片")).toBeVisible();
    await act(async () => { finish("第一张图片"); });
    expect(screen.getByLabelText("识别结果")).toHaveValue("第二张图片");
  });
});

describe("二维码", () => {
  it("keeps generator text protected during recognition, on cancelled navigation and until export succeeds", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    expect(hasDraft()).toBe(false);
    fireEvent.change(screen.getByLabelText("二维码内容"), { target: { value: "输入文字" } });
    await user.click(button("识别二维码"));
    expect(hasDraft()).toBe(true);
    await user.click(screen.getByRole("link", { name: "返回工具箱" }));
    expect(confirm).toHaveBeenCalledOnce();
    vi.mocked(invoke).mockResolvedValueOnce(png);
    await user.click(button("生成二维码"));
    expect(screen.getByLabelText("二维码内容")).toHaveValue("输入文字");
    await screen.findByAltText("生成的二维码");
    vi.mocked(save).mockResolvedValueOnce(null).mockResolvedValueOnce("/test/code.png").mockResolvedValueOnce("/test/code.png");
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("full")).mockResolvedValueOnce(undefined);
    await user.click(button("另存为 PNG"));
    expect(hasDraft()).toBe(true);
    await user.click(button("另存为 PNG"));
    expect(await screen.findByRole("alert")).toHaveTextContent("无法保存");
    expect(hasDraft()).toBe(true);
    await user.click(button("另存为 PNG"));
    await screen.findByText("已保存，可再次另存");
    expect(hasDraft()).toBe(false);
    await user.type(screen.getByLabelText("二维码内容"), "!");
    expect(hasDraft()).toBe(true);
    await user.click(button("清空"));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("清空"));
    expect(screen.getByLabelText("二维码内容")).toHaveValue("输入文字!");
    expect(hasDraft()).toBe(true);
    confirm.mockReturnValueOnce(true);
    await user.click(button("清空"));
    expect(hasDraft()).toBe(false);
  });

  it("does not mark new QR input exported when an earlier write completes late", async () => {
    let finish!: () => void;
    vi.mocked(invoke).mockResolvedValueOnce(png);
    vi.mocked(save).mockResolvedValueOnce("/test/code.png");
    vi.mocked(writeFile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    const field = screen.getByLabelText("二维码内容");
    fireEvent.change(field, { target: { value: "第一稿" } });
    await screen.findByAltText("生成的二维码");
    fireEvent.click(button("另存为 PNG"));
    await waitFor(() => expect(writeFile).toHaveBeenCalledOnce());
    fireEvent.change(field, { target: { value: "第二稿" } });
    await act(async () => finish());
    expect(hasDraft()).toBe(true);
    expect(field).toHaveValue("第二稿");
    expect(screen.queryByText("已保存，可再次另存")).toBeNull();
  });

  it("checks the UTF-8 byte limit, generates locally and saves only to a new path", async () => {
    const user = userEvent.setup();
    vi.mocked(invoke).mockResolvedValueOnce(png);
    vi.mocked(save).mockResolvedValueOnce(null).mockResolvedValueOnce("/test/code.png");
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    const field = screen.getByLabelText("二维码内容");
    fireEvent.change(field, { target: { value: "字".repeat(683) } });
    expect(screen.getByRole("alert")).toHaveTextContent("内容过长");
    expect(screen.getByText("2049 / 2048 字节")).toBeVisible();
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: " 方寸 " } });
    expect(await screen.findByAltText("生成的二维码")).toHaveAttribute("src", png);
    expect(invoke).toHaveBeenCalledWith("generate_qr_code", { text: " 方寸 " });
    await user.click(button("另存为 PNG"));
    expect(writeFile).not.toHaveBeenCalled();
    await user.click(button("另存为 PNG"));
    await waitFor(() => expect(writeFile).toHaveBeenCalledWith("/test/code.png", bytes, { createNew: true }));
    await user.click(button("清空"));
    expect(button("另存为 PNG")).toBeDisabled();
    expect(screen.queryByAltText("生成的二维码")).toBeNull();
  });

  it("pastes QR content on request without replacing a newer draft", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    const field = screen.getByLabelText("二维码内容");
    await navigator.clipboard.writeText("方寸");
    await user.click(button("粘贴"));
    await waitFor(() => expect(field).toHaveValue("方寸"));
    await user.click(button("清空"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("清空"));
    let resolve!: (value: string) => void;
    const pending = new Promise<string>(done => { resolve = done; });
    vi.spyOn(navigator.clipboard, "readText").mockReturnValueOnce(pending);
    await user.click(button("粘贴"));
    fireEvent.change(field, { target: { value: "新内容" } });
    await act(async () => { resolve("旧内容"); });
    expect(field).toHaveValue("新内容");
  });

  it("clears pasted CRLF text on confirmation but never clears newer QR edits", async () => {
    const user = userEvent.setup();
    // A slow confirmation can exceed the QR preview debounce.
    vi.mocked(invoke).mockImplementation(async command => {
      expect(command).toBe("generate_qr_code");
      return png;
    });
    let accept!: (ok: boolean) => void;
    vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockImplementationOnce(() =>
      new Promise<boolean>(resolve => { accept = resolve; }) as unknown as boolean);
    vi.spyOn(navigator.clipboard, "readText").mockResolvedValueOnce("上行\r\n下行");
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    const field = screen.getByLabelText("二维码内容");
    await user.click(button("粘贴"));
    expect(field).toHaveValue("上行\n下行");
    await user.click(button("清空"));
    expect(field).toHaveValue("");
    fireEvent.change(field, { target: { value: "原始输入" } });
    fireEvent.click(button("清空"));
    fireEvent.change(field, { target: { value: "修改后" } });
    await act(async () => accept(true));
    expect(field).toHaveValue("修改后");
    expect(hasDraft()).toBe(true);
  });

  it("copies the generated PNG and leaves saving available if clipboard access is denied", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("ClipboardItem", class {
      constructor(private data: Record<string, Blob>) {}
      getType(type: string) { return this.data[type]; }
    });
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    vi.mocked(invoke).mockResolvedValueOnce(png);
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    await user.type(screen.getByLabelText("二维码内容"), "abc");
    await screen.findByAltText("生成的二维码");
    expect(hasDraft()).toBe(true);
    await user.click(button("复制图片"));
    expect(hasDraft()).toBe(false);
    const blob = await write.mock.calls[0][0][0].getType("image/png");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    await user.click(button("已复制"));
    expect(await screen.findByRole("alert")).toHaveTextContent("请另存图片");
    expect(button("另存为 PNG")).toBeEnabled();
  });

  it("reads a dropped QR link as plain text without opening it or losing the generator draft", async () => {
    const open = vi.spyOn(window, "open");
    const url = "https://example.com/";
    vi.mocked(invoke).mockResolvedValueOnce(url);
    render(<MemoryRouter><QrPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("二维码内容"), { target: { value: "草稿" } });
    fireEvent.click(button("识别二维码"));
    fireEvent.drop(button("选择图片"), { dataTransfer: { files: [source()] } });
    expect(await screen.findByDisplayValue(url)).toHaveAttribute("readonly");
    expect(invoke).toHaveBeenCalledWith("read_qr_code", bytes);
    expect(screen.queryByRole("link", { name: url })).toBeNull();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(button("生成二维码"));
    expect(screen.getByLabelText("二维码内容")).toHaveValue("草稿");
  });
});

describe("图片处理", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillRect: vi.fn(), drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback, type) => callback(new Blob([bytes], { type })));
  });

  it("keeps proportions until unlocked and blocks invalid or excessively large output", async () => {
    render(<MemoryRouter><ImagePage /></MemoryRouter>);
    choose();
    await screen.findByAltText("处理后图片");
    const width = screen.getByLabelText("宽度");
    const height = screen.getByLabelText("高度");
    fireEvent.change(width, { target: { value: "300" } });
    expect(height).toHaveValue(150);
    fireEvent.click(button("锁定原图比例"));
    fireEvent.change(height, { target: { value: "4000" } });
    expect(width).toHaveValue(300);
    fireEvent.change(width, { target: { value: "5000" } });
    expect(screen.getByRole("alert")).toHaveTextContent("1600 万像素");
    expect(button("另存为 JPEG")).toBeDisabled();
    fireEvent.change(width, { target: { value: "0" } });
    expect(button("另存为 JPEG")).toBeDisabled();
    fireEvent.click(button("重置尺寸"));
    expect(width).toHaveValue(800);
    expect(height).toHaveValue(400);
    expect(button("锁定原图比例")).toHaveAttribute("aria-pressed", "true");
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("offers a smaller canvas for large sources and recovers after encoding fails", async () => {
    vi.stubGlobal("Image", class {
      naturalWidth = 7000;
      naturalHeight = 4200;
      decode = async () => {};
    });
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(callback => callback(null));
    render(<MemoryRouter><ImagePage /></MemoryRouter>);
    choose();
    expect(await screen.findByRole("alert")).toHaveTextContent("请缩小尺寸");
    expect(button("另存为 JPEG")).toBeDisabled();
    expect(screen.getByText(/已按画布限制缩小/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("宽度"), { target: { value: "2000" } });
    expect(screen.getByLabelText("高度")).toHaveValue(1200);
    expect(await screen.findByAltText("处理后图片")).toBeVisible();
    expect(button("另存为 JPEG")).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("uses the adjusted JPEG quality, preserves PNG transparency and never retries writes in overwrite mode", async () => {
    vi.mocked(save).mockResolvedValueOnce("/test/示例.png").mockResolvedValueOnce("/test/副本.png");
    vi.mocked(writeFile).mockRejectedValueOnce("File exists").mockResolvedValueOnce(undefined);
    render(<MemoryRouter><ImagePage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("图片质量"), { target: { value: "71" } });
    choose();
    await screen.findByAltText("处理后图片");
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenLastCalledWith(expect.any(Function), "image/jpeg", 0.71);
    const fill = document.createElement("canvas").getContext("2d")!.fillRect;
    expect(fill).toHaveBeenCalledWith(0, 0, 800, 400);
    vi.mocked(fill).mockClear();
    fireEvent.click(button(/PNG/));
    expect((await screen.findByAltText("处理后图片")).getAttribute("src")).toBe(png);
    expect(fill).not.toHaveBeenCalled();
    fireEvent.click(button("另存为 PNG"));
    expect(await screen.findByRole("alert")).toHaveTextContent("请使用新文件名");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "示例-方寸.png" }));
    expect(writeFile).toHaveBeenCalledExactlyOnceWith("/test/示例.png", bytes, { createNew: true });
    fireEvent.click(button("另存为 PNG"));
    expect(await screen.findByText(/已保存/)).toBeVisible();
    expect(writeFile).toHaveBeenLastCalledWith("/test/副本.png", bytes, { createNew: true });
  });

  it("keeps the chosen format across files while resetting per-image dimensions", async () => {
    render(<MemoryRouter><ImagePage /></MemoryRouter>);
    fireEvent.click(button(/PNG/));
    choose();
    await screen.findByAltText("处理后图片");
    expect(button("另存为 PNG")).toBeEnabled();
    fireEvent.change(screen.getByLabelText("宽度"), { target: { value: "200" } });
    choose(new File([bytes], "第二张.jpg", { type: "image/jpeg" }));
    await screen.findByText("第二张.jpg");
    expect(screen.getByLabelText("宽度")).toHaveValue(800);
    expect(screen.getByLabelText("高度")).toHaveValue(400);
    expect(button(/^PNG/)).toHaveAttribute("aria-pressed", "true");
  });
});
