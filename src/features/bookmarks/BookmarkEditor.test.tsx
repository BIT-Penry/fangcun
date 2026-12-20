import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as aiService from "../../shared/aiService";
import { BookmarkEditor } from "./BookmarkEditor";

const baseProps = {
  bookmark: null,
  folders: [],
  availableTags: [],
  onClose: vi.fn(),
  onSave: vi.fn().mockResolvedValue(undefined),
};

const service: aiService.AiSettings = {
  configured: true, provider: "custom", displayName: "测试服务", baseUrl: "https://model.example/v1", model: "sample",
};

describe("BookmarkEditor metadata", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("prefills the full nested path when adding within a folder", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<BookmarkEditor {...baseProps} onSave={onSave} initialFolderId="child" folders={[
      { id: "parent", name: "研究", parentId: null },
      { id: "child", name: "论文", parentId: "parent" },
    ]} />);
    await user.type(screen.getByLabelText("网页地址"), "https://example.com");
    await user.type(screen.getByLabelText(/标题/), "示例");
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ folderName: "研究 / 论文" })));
  });

  it("keeps tabbing local and fills empty fields only after explicit selection", async () => {
    const user = userEvent.setup();
    const metadataLoader = vi.fn().mockResolvedValue({
      title: "Example Docs",
      description: "Reference guide",
      faviconUrl: "https://example.com/icon.png",
      aiEnhanced: false,
      warning: null,
    });
    render(<BookmarkEditor {...baseProps} metadataLoader={metadataLoader} />);

    await user.type(screen.getByLabelText("网页地址"), "https://example.com/docs");
    await user.tab();
    expect(metadataLoader).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "联网读取" }));

    await waitFor(() => expect(metadataLoader).toHaveBeenCalledWith("https://example.com/docs"));
    expect(await screen.findByDisplayValue("Example Docs")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Reference guide")).toBeInTheDocument();
    expect(screen.getByText("已读取网页原始信息")).toBeInTheDocument();
  });

  it("preserves text the user already entered", async () => {
    const user = userEvent.setup();
    const metadataLoader = vi.fn().mockResolvedValue({
      title: "Fetched title",
      description: "Fetched description",
      faviconUrl: null,
      aiEnhanced: false,
      warning: null,
    });
    render(<BookmarkEditor {...baseProps} metadataLoader={metadataLoader} />);

    await user.type(screen.getByLabelText(/标题/), "My title");
    await user.type(screen.getByLabelText("网页地址"), "https://example.com");
    await user.click(screen.getByLabelText("简介"));
    expect(metadataLoader).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "联网读取" }));

    await screen.findByDisplayValue("Fetched description");
    expect(screen.getByDisplayValue("My title")).toBeInTheDocument();
  });

  it("keeps manual saving available when metadata fetching fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(aiService, "getAiServiceConfig").mockResolvedValue(service);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onSave = vi.fn().mockResolvedValue(undefined);
    const aiMetadataLoader = vi.fn().mockRejectedValue(new Error("offline"));
    render(<BookmarkEditor {...baseProps} onSave={onSave} aiMetadataLoader={aiMetadataLoader} />);

    await user.type(screen.getByLabelText("网页地址"), "https://example.com");
    await user.click(screen.getByRole("button", { name: "AI 获取网页信息" }));
    expect(await screen.findByText("offline")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/标题/), "Manual title");
    await user.click(screen.getByRole("button", { name: "保存书签" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: "Manual title",
      faviconUrl: "",
    })));
  });

  it("uses AI metadata when the user explicitly requests AI整理", async () => {
    const user = userEvent.setup();
    vi.spyOn(aiService, "getAiServiceConfig").mockResolvedValue(service);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const aiMetadataLoader = vi.fn().mockResolvedValue({
      title: "面向开发者的示例文档",
      description: "介绍示例接口的主要用途与使用方式。",
      faviconUrl: "https://example.com/icon.png",
      aiEnhanced: true,
      warning: null,
    });
    render(<BookmarkEditor {...baseProps} aiMetadataLoader={aiMetadataLoader} />);

    await user.type(screen.getByLabelText("网页地址"), "https://example.com/docs");
    await user.click(screen.getByRole("button", { name: "AI 获取网页信息" }));

    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/example\.com.*域名、标题、简介和正文片段.*测试服务.*model\.example.*费用/s));
    expect(confirm.mock.calls[0][0]).not.toMatch(/\/docs|\/v1/);
    await waitFor(() => expect(aiMetadataLoader).toHaveBeenCalledExactlyOnceWith("https://example.com/docs", {
      name: service.displayName, endpoint: service.baseUrl,
    }));
    expect(await screen.findByDisplayValue("面向开发者的示例文档")).toBeInTheDocument();
    expect(screen.getByDisplayValue("介绍示例接口的主要用途与使用方式。")).toBeInTheDocument();
    expect(screen.getByText("AI 已生成标题与简介，可继续修改")).toBeInTheDocument();
  });

  it("先核对服务，确认前不读网页，取消后仍可单独读取和保存", async () => {
    const user = userEvent.setup();
    let answer!: (ok: boolean) => void;
    const pending = new Promise<boolean>(resolve => { answer = resolve; });
    vi.spyOn(aiService, "getAiServiceConfig").mockResolvedValue(service);
    vi.spyOn(window, "confirm").mockReturnValue(pending as unknown as boolean);
    const aiMetadataLoader = vi.fn().mockResolvedValue({ title: "AI 标题" });
    const metadataLoader = vi.fn().mockResolvedValue({ title: "网页标题" });
    const onSave = vi.fn();
    render(<BookmarkEditor {...baseProps} metadataLoader={metadataLoader} aiMetadataLoader={aiMetadataLoader} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("网页地址"), { target: { value: "https://example.org/docs?lang=zh" } });
    await user.click(screen.getByRole("button", { name: "AI 获取网页信息" }));
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(aiMetadataLoader).not.toHaveBeenCalled();
    expect(metadataLoader).not.toHaveBeenCalled();
    await act(async () => { answer(false); await pending; });
    expect(screen.getByRole("button", { name: "AI 获取网页信息" })).toHaveFocus();
    expect(aiMetadataLoader).not.toHaveBeenCalled();
    expect(metadataLoader).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "联网读取" }));
    expect(await screen.findByDisplayValue("网页标题")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({title: "网页标题"}));
  });

  it.each([
    ["未配置", /请先.*配置 AI 服务/],
    ["读取失败", /未能读取智能服务设置/],
    ["地址无效", /接收地址无效/],
  ] as const)("智能服务%s时不访问网站或 AI，保留手动保存", async (reason, hint) => {
    const user = userEvent.setup();
    const config = vi.spyOn(aiService, "getAiServiceConfig");
    if (reason === "读取失败") config.mockRejectedValue(new Error("unavailable"));
    else if (reason === "地址无效") config.mockResolvedValue({ ...service, baseUrl: "invalid" });
    else config.mockResolvedValue({ ...service, configured: false });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const loader = vi.fn().mockResolvedValue({ title: "网页标题" });
    const onSave = vi.fn();
    render(<BookmarkEditor {...baseProps} metadataLoader={loader} aiMetadataLoader={loader} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("网页地址"), { target: { value: "https://example.org/" } });
    await user.click(screen.getByRole("button", { name: "AI 获取网页信息" }));
    expect(await screen.findByText(hint)).toBeVisible();
    expect(confirm).not.toHaveBeenCalled();
    expect(loader).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it.each(["修改网址", "关闭编辑器"])("核对服务后%s时失效，即使确认也不访问网站", async action => {
    let answer!: (ok: boolean) => void;
    const pending = new Promise<boolean>(resolve => { answer = resolve; });
    vi.spyOn(aiService, "getAiServiceConfig").mockResolvedValue(service);
    vi.spyOn(window, "confirm").mockReturnValue(pending as unknown as boolean);
    const loader = vi.fn().mockResolvedValue({ title: "网页标题" });
    const view = render(<BookmarkEditor {...baseProps} metadataLoader={loader} aiMetadataLoader={loader} />);
    const url = screen.getByLabelText("网页地址");
    fireEvent.change(url, { target: { value: "https://example.org/a" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "AI 获取网页信息" }));
    expect(window.confirm).toHaveBeenCalledOnce();
    if (action === "关闭编辑器") view.unmount();
    else {
      fireEvent.change(url, { target: { value: "https://example.org/b" } });
      fireEvent.change(url, { target: { value: "https://example.org/a" } });
    }
    await act(async () => { answer(true); await pending; });
    expect(loader).not.toHaveBeenCalled();
  });

  it("读取配置时修改网址不弹出过期请求，也不发送", async () => {
    let finish!: (value: aiService.AiSettings) => void;
    const config = new Promise<aiService.AiSettings>(resolve => { finish = resolve; });
    vi.spyOn(aiService, "getAiServiceConfig").mockReturnValue(config);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const loader = vi.fn().mockResolvedValue({ title: "网页标题" });
    render(<BookmarkEditor {...baseProps} metadataLoader={loader} aiMetadataLoader={loader} />);
    const url = screen.getByLabelText("网页地址");
    fireEvent.change(url, { target: { value: "https://example.org/a" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "AI 获取网页信息" }));
    fireEvent.change(url, { target: { value: "https://example.org/b" } });
    await act(async () => { finish(service); await config; });
    expect(window.confirm).not.toHaveBeenCalled();
    expect(loader).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "保存书签" })).toBeEnabled();
  });

  it("将确认的服务名与端点绑定到本次原生命令", async () => {
    const invoke = vi.fn().mockResolvedValueOnce(service).mockResolvedValueOnce("确认")
      .mockResolvedValueOnce({ title: "整理结果", aiEnhanced: true });
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    render(<BookmarkEditor {...baseProps} />);
    fireEvent.change(screen.getByLabelText("网页地址"), { target: { value: "https://example.org/doc?lang=zh#part" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "AI 获取网页信息" }));
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["get_ai_service_config", "plugin:dialog|message", "fetch_ai_bookmark_metadata"]);
    expect(invoke.mock.calls[2][1]).toEqual({
      url: "https://example.org/doc?lang=zh", recipient: { name: service.displayName, endpoint: service.baseUrl },
    });
    expect(screen.getByDisplayValue("整理结果")).toBeVisible();
  });

  it("selects nested folders and reuses existing tags", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<BookmarkEditor {...baseProps} onSave={onSave} availableTags={["研究", "工具"]} folders={[
      { id: "research", name: "研究", parentId: null },
      { id: "papers", name: "论文", parentId: "research" },
    ]} />);

    await user.type(screen.getByLabelText("网页地址"), "https://example.com");
    await user.click(screen.getByRole("button", { name: "选择已有文件夹" }));
    expect(screen.queryByText("论文")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "进入文件夹 研究" }));
    await user.click(screen.getByRole("button", { name: "进入文件夹 论文" }));
    await user.click(screen.getByRole("button", { name: "选择文件夹 研究 / 论文" }));
    await user.click(screen.getByLabelText("搜索或新建书签标签"));
    await user.click(screen.getByRole("checkbox", { name: "研究" }));
    expect(screen.getByRole("checkbox", { name: "研究" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "保存书签" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      folderName: "研究 / 论文",
      tags: ["研究"],
    })));
  });
});

const savedBookmark = {
  id: "existing", url: "https://example.com/docs", normalizedUrl: "https://example.com/docs",
  title: "我的标题", description: "我的简介", faviconUrl: "https://example.com/old.png",
  folderId: null, folderName: "研究", tags: ["资料"], createdAt: "2026-01-01", updatedAt: "2026-01-01",
};

describe("bookmark source refresh", () => {
  it("旧书签图标仅在本次编辑显式加载，失败可以重试，保存后保留地址", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const edit = () => render(<BookmarkEditor {...baseProps} bookmark={savedBookmark} onSave={onSave} />);
    const first = edit();
    expect(screen.queryByRole("img")).toBeNull();
    const load = screen.getByRole("button", { name: "加载网站图标" });
    expect(load).toHaveAccessibleDescription(/example\.com/);
    await user.click(load);
    const image = screen.getByRole("img", { name: "网站图标" });
    expect(image).toHaveAttribute("src", savedBookmark.faviconUrl);
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    fireEvent.error(image);
    expect(screen.queryByRole("img")).toBeNull();
    await user.click(screen.getByRole("button", { name: /重试/ }));
    fireEvent.load(screen.getByRole("img", { name: "网站图标" }));
    await user.type(screen.getByLabelText("标题"), "（修订）");
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ faviconUrl: savedBookmark.faviconUrl }));
    first.unmount();
    edit();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("撤销网址修改后，原图标地址随书签保留且不会加载", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<BookmarkEditor {...baseProps} bookmark={savedBookmark} onSave={onSave} />);
    const url = screen.getByLabelText("网页地址");
    fireEvent.change(url, { target: { value: "https://elsewhere.example/" } });
    expect(screen.queryByRole("button", { name: "加载网站图标" })).toBeNull();
    fireEvent.change(url, { target: { value: savedBookmark.url } });
    expect(screen.queryByRole("img")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "保存书签" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ faviconUrl: savedBookmark.faviconUrl }));
  });

  it("previews on opening, preserves local values until applied and saves the same categories", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const metadataLoader = vi.fn().mockResolvedValue({ title: "来源标题", description: null,
      faviconUrl: "https://example.com/new.png", warning: null, aiEnhanced: false });
    render(<BookmarkEditor {...baseProps} bookmark={savedBookmark} refreshOnOpen metadataLoader={metadataLoader} onSave={onSave} />);
    expect(await screen.findByText("来源标题")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("button", { name: "加载网站图标" })).toHaveAccessibleDescription(/example\.com/);
    expect(metadataLoader).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue("我的标题")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "使用来源信息" }));
    expect(screen.getByDisplayValue("来源标题")).toBeInTheDocument();
    expect(screen.getByDisplayValue("我的简介")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({title: "来源标题", description: "我的简介",
      faviconUrl: "https://example.com/new.png", folderName: "研究", tags: ["资料"]}));
  });

  it("allows retry after failure without saving or clearing local content", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const metadataLoader = vi.fn().mockRejectedValueOnce(new Error("网络不可用"))
      .mockResolvedValueOnce({title: "重试结果", description: null, faviconUrl: null, warning: null, aiEnhanced: false});
    render(<BookmarkEditor {...baseProps} bookmark={savedBookmark} refreshOnOpen metadataLoader={metadataLoader} onSave={onSave} />);
    expect(await screen.findByText("网络不可用")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新读取" }));
    expect(await screen.findByText("重试结果")).toBeInTheDocument();
    expect(screen.getByDisplayValue("我的标题")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(onSave).not.toHaveBeenCalled();
  });
});

it("中文候选确认不会创建标签，Esc 先收起标签再询问是否放弃书签", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<BookmarkEditor {...baseProps} onClose={onClose} />);
  await user.type(screen.getByLabelText("标题"), "待整理的文献");
  const input = screen.getByLabelText("搜索或新建书签标签");
  await user.type(input, "研究");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(input).toHaveValue("研究");
  expect(screen.queryByLabelText("移除标签 研究")).toBeNull();
  await user.keyboard("{Enter}");
  expect(screen.getByLabelText("移除标签 研究")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(confirm).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("待整理的文献")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "取消" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledTimes(2);
  confirm.mockRestore();
});

it("键盘焦点留在书签弹窗，关闭后回到入口", async () => {
  const user = userEvent.setup();
  render(<button>入口</button>);
  const trigger = screen.getByRole("button", { name: "入口" });
  trigger.focus();
  const view = render(<BookmarkEditor {...baseProps} />);
  const first = screen.getByRole("button", { name: "关闭" });
  const last = screen.getByRole("button", { name: "保存书签" });
  last.focus();
  await user.tab();
  expect(first).toHaveFocus();
  await user.tab({ shift: true });
  expect(last).toHaveFocus();
  view.unmount();
  expect(trigger).toHaveFocus();
});

it.each(["取消", "保存书签"])("网址仍有焦点时点击%s不会触发意外联网", async name => {
  const user = userEvent.setup();
  const metadataLoader = vi.fn();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<BookmarkEditor {...baseProps} metadataLoader={metadataLoader} />);
  await user.type(screen.getByLabelText("网页地址"), "https://example.org/only");
  await user.click(screen.getByRole("button", { name }));
  expect(metadataLoader).not.toHaveBeenCalled();
  expect(name === "取消" ? baseProps.onClose : baseProps.onSave).toHaveBeenCalledTimes(1);
  confirm.mockRestore();
});

it("保存过程中冻结全部编辑控件，失败后保留原稿并可修改重试", async () => {
  const user = userEvent.setup();
  let reject!: (reason: Error) => void;
  const save = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce(undefined);
  render(<BookmarkEditor {...baseProps} onSave={save} />);
  const title = screen.getByLabelText("标题");
  await user.type(title, "初稿");
  await user.type(screen.getByLabelText("网页地址"), "https://example.org/");
  await user.click(screen.getByRole("button", { name: "保存书签" }));
  for (const label of ["标题", "简介", "网页地址", "搜索或新建书签标签"]) {
    expect(screen.getByLabelText(label)).toBeDisabled();
  }
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveFocus();
  await user.tab();
  expect(dialog).toHaveFocus();
  await user.tab({ shift: true });
  expect(dialog).toHaveFocus();
  await user.type(title, "不应被接收");
  fireEvent.submit(title.closest("form")!);
  expect(save).toHaveBeenCalledOnce();
  expect(title).toHaveValue("初稿");
  reject(new Error("暂时无法保存"));
  expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法保存");
  expect(screen.getByRole("button", { name: "保存书签" })).toHaveFocus();
  await user.type(title, "修订");
  await user.click(screen.getByRole("button", { name: "保存书签" }));
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ title: "初稿修订" }));
});
