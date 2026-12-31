import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { BookmarksProvider } from "./BookmarksContext";
import { BookmarksPage } from "./BookmarksPage";
import type { Bookmark, BookmarksStore } from "./types";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { getAiServiceConfig } from "../../shared/aiService";
import { fetchBookmarkMetadata, fetchImportBookmarkMetadata } from "./metadata";

vi.mock("../../shared/aiService", () => ({
  getAiServiceConfig: vi.fn().mockResolvedValue({
    configured: true, provider: "custom", displayName: "测试服务", baseUrl: "https://model.example/v1", model: "sample",
  }),
}));
vi.mock("./metadata", () => ({
  fetchBookmarkMetadata: vi.fn().mockResolvedValue({ title: null, description: null, faviconUrl: null, aiEnhanced: false, warning: null }),
  fetchAiBookmarkMetadata: vi.fn().mockResolvedValue({ title: null, description: null, faviconUrl: null, aiEnhanced: false, warning: null }),
  fetchImportBookmarkMetadata: vi.fn().mockResolvedValue({ title: null, description: null, faviconUrl: null, aiEnhanced: false, warning: null }),
}));
vi.mock("../../shared/openExternal", () => ({ openExternalUrl: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn().mockResolvedValue("/tmp/fangcun-bookmarks.html") }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(), writeTextFile: vi.fn().mockResolvedValue(undefined) }));

const savedBookmark: Bookmark = {
  id: "bookmark-1",
  url: "https://pytorch.org/docs",
  normalizedUrl: "https://pytorch.org/docs",
  title: "PyTorch 文档",
  description: "常用 API 参考",
  faviconUrl: "https://pytorch.org/favicon.ico",
  folderId: "folder-1",
  folderName: "研究资料",
  tags: ["深度学习", "文档"],
  createdAt: "2026-08-21T00:00:00.000Z",
  updatedAt: "2026-08-21T00:00:00.000Z",
};

function createStore(overrides: Partial<BookmarksStore> = {}): BookmarksStore {
  return {
    listBookmarks: vi.fn().mockResolvedValue([savedBookmark]),
    listFolders: vi.fn().mockResolvedValue([{ id: "folder-1", name: "研究资料", parentId: null }]),
    createBookmark: vi.fn().mockResolvedValue(undefined),
    createFolder: vi.fn().mockResolvedValue("folder-new"),
    renameFolder: vi.fn().mockResolvedValue(undefined),
    updateBookmark: vi.fn().mockResolvedValue(undefined),
    updateBookmarkMetadata: vi.fn().mockResolvedValue(undefined),
    deleteBookmark: vi.fn().mockResolvedValue(undefined),
    deleteFolder: vi.fn().mockResolvedValue(undefined),
    moveBookmark: vi.fn().mockResolvedValue(undefined),
    moveFolder: vi.fn().mockResolvedValue(undefined),
    importBookmarks: vi.fn().mockResolvedValue({ importedCount: 0, updatedCount: 0, skippedCount: 0, enrichmentTargets: [] }),
    searchBookmarks: vi.fn().mockResolvedValue([]),
    countExistingBookmarks: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

function renderPage(repository: BookmarksStore, browser: "system" | "chrome" = "system", route = "/bookmarks") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <BrowserPreferenceProvider initialPreference={browser}>
        <BookmarksProvider repository={repository}><BookmarksPage /></BookmarksProvider>
      </BrowserPreferenceProvider>
    </MemoryRouter>,
  );
}

describe("BookmarksPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.setItem("fangcun:bookmarks:density", JSON.stringify("cards"));
  });

  it("卡片、置顶、列表和文件夹均不自动访问旧图标地址", async () => {
    const user = userEvent.setup();
    const { container } = renderPage(createStore({
      listBookmarks: async () => [{ ...savedBookmark, pinnedAt: savedBookmark.createdAt }],
    }));
    await screen.findByRole("heading", { name: savedBookmark.title });
    expect(screen.getByRole("region", { name: "常用置顶" })).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
    await user.click(screen.getByRole("button", { name: "切换到列表视图" }));
    expect(container.querySelector("img")).toBeNull();
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    await user.click(screen.getByRole("button", { name: "查看文件夹 研究资料" }));
    expect(screen.getByRole("button", { name: "打开书签 PyTorch 文档" })).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
  });

  it("shows only unfiled items from home and retains card and row actions", async () => {
    sessionStorage.removeItem("fangcun:bookmarks:density");
    const user = userEvent.setup();
    const unfiled = { ...savedBookmark, id: "b2", folderId: null, folderName: null, title: "待归档" };
    renderPage(createStore({ listBookmarks: async () => [savedBookmark, unfiled] }), "system", "/bookmarks?unfiled=1");
    await user.click(await screen.findByRole("button", { name: "更多操作 待归档" }));
    expect(screen.getByRole("button", { name: "更新网页信息" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByText(savedBookmark.title)).not.toBeInTheDocument();
    expect(screen.getByText("1 条资料")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    await user.click(screen.getByRole("button", { name: "复制 PyTorch 文档 的链接" }));
    expect(await navigator.clipboard.readText()).toBe(savedBookmark.url);
    await user.click(screen.getByRole("button", { name: "切换到卡片视图" }));
    expect(screen.getByRole("heading", { name: savedBookmark.title })).toBeInTheDocument();
  });

  it("shows tag controls only while a bookmark uses a tag and clears obsolete filters", async () => {
    sessionStorage.removeItem("fangcun:bookmarks:density");
    sessionStorage.setItem("fangcun:bookmarks:tag", JSON.stringify("旧标签"));
    const user = userEvent.setup();
    let tags: string[] = [];
    renderPage(createStore({
      listBookmarks: async () => [{ ...savedBookmark, tags }],
      updateBookmark: async (_, input) => { tags = input.tags; },
    }));

    const edit = () => screen.findByRole("button", { name: "编辑 PyTorch 文档" });
    await edit();
    expect(screen.queryByLabelText("按标签筛选")).toBeNull();
    expect(screen.queryByText("标签")).toBeNull();
    await user.click(await edit());
    await user.type(screen.getByLabelText("搜索或新建书签标签"), "API{Enter}");
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    await user.selectOptions(await screen.findByLabelText("按标签筛选"), "API");
    expect(screen.getByText("标签")).toBeVisible();

    await user.click(await edit());
    await user.click(screen.getByRole("button", { name: "移除标签 API" }));
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    await waitFor(() => expect(screen.queryByLabelText("按标签筛选")).toBeNull());
    expect(await edit()).toBeVisible();
    expect(screen.queryByText("标签")).toBeNull();
    expect(screen.queryByRole("button", { name: "清除筛选" })).toBeNull();
  });

  it("resets a stale folder filter when following a global search", async () => {
    sessionStorage.setItem("fangcun:bookmarks:folder", JSON.stringify("__root__"));
    renderPage(createStore(), "system", "/bookmarks?q=PyTorch");
    expect(await screen.findByRole("heading", { name: savedBookmark.title })).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("PyTorch");
  });

  it("starts a quick add in the filtered folder and can reopen the new bookmark without clearing filters", async () => {
    const user = userEvent.setup();
    const added = { ...savedBookmark, id: "added", title: "新书签", url: "https://example.org/",
      normalizedUrl: "https://example.org/", folderId: null, folderName: null, tags: [] };
    const store = createStore({ listBookmarks: vi.fn().mockResolvedValueOnce([savedBookmark]).mockResolvedValue([added, savedBookmark]) });
    renderPage(store);
    await screen.findByText(savedBookmark.title);
    const folder = screen.getByLabelText("按文件夹筛选");
    await user.click(folder);
    await user.click(screen.getByRole("treeitem", { name: "研究资料" }));
    fireEvent(window, new CustomEvent("fangcun:quick-add"));
    const path = screen.getByLabelText("新建文件夹路径");
    expect(path).toHaveValue("研究资料");
    await user.clear(path);
    await user.type(screen.getByLabelText("网页地址"), added.url);
    await user.type(screen.getByPlaceholderText("留空时使用网站域名"), added.title);
    await user.click(screen.getByRole("button", { name: "保存书签" }));
    expect(await screen.findByText("已保存，当前筛选未显示")).toBeVisible();
    expect(store.createBookmark).toHaveBeenCalledWith(expect.objectContaining({ folderName: "" }));
    await user.click(screen.getByRole("button", { name: "查看" }));
    expect(screen.getByLabelText("网页地址")).toHaveValue(added.url);
    expect(folder).toHaveTextContent("研究资料");
  });

  it("waits for folders when creating a bookmark from home under an existing filter", async () => {
    sessionStorage.setItem("fangcun:bookmarks:folder", JSON.stringify("folder-1"));
    renderPage(createStore(), "system", "/bookmarks?new=1");
    expect(await screen.findByLabelText("新建文件夹路径")).toHaveValue("研究资料");
  });

  it("refreshes from the card and only updates the existing bookmark after confirmation", async () => {
    const user = userEvent.setup();
    const store = createStore();
    vi.mocked(fetchBookmarkMetadata).mockResolvedValueOnce({title: "最新文档", description: null, faviconUrl: null, aiEnhanced: false, warning: null});
    renderPage(store);
    await user.click(await screen.findByRole("button", { name: "更新 PyTorch 文档" }));
    const dialog = await screen.findByRole("dialog", { name: "更新网页信息" });
    expect(await within(dialog).findByText("最新文档")).toBeInTheDocument();
    expect(store.updateBookmark).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "使用来源信息" }));
    await user.click(within(dialog).getByRole("button", { name: "保存书签" }));
    await waitFor(() => expect(store.updateBookmark).toHaveBeenCalledWith("bookmark-1", expect.objectContaining({title: "最新文档", description: "常用 API 参考", folderName: "研究资料", tags: ["深度学习", "文档"]})));
    expect(store.createBookmark).not.toHaveBeenCalled();
  });

  it("opens the exact bookmark selected from the homepage", async () => {
    renderPage(createStore(), "system", "/bookmarks?edit=bookmark-1");

    const dialog = await screen.findByRole("dialog", { name: "编辑书签" });
    expect(within(dialog).getByLabelText(/标题/)).toHaveValue("PyTorch 文档");
  });

  it("loads local bookmarks and filters across their metadata", async () => {
    const user = userEvent.setup();
    renderPage(createStore());

    expect(await screen.findByRole("heading", { name: "PyTorch 文档" })).toBeInTheDocument();
    await user.click(screen.getByLabelText("按文件夹筛选"));
    expect(screen.getAllByText("研究资料")).toHaveLength(2);
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("searchbox", { name: "搜索书签" }), "不存在");
    expect(screen.getByRole("heading", { name: "没有符合条件的书签" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(screen.getByRole("heading", { name: "PyTorch 文档" })).toBeInTheDocument();
  });

  it("sorts bookmark cards while keeping recently updated as the default", async () => {
    const user = userEvent.setup();
    const older: Bookmark = {
      ...savedBookmark,
      id: "bookmark-older",
      title: "Alpha 文档",
      url: "https://alpha.example.com",
      normalizedUrl: "https://alpha.example.com/",
      createdAt: "2026-08-19T00:00:00.000Z",
      updatedAt: "2026-08-20T00:00:00.000Z",
    };
    const newer: Bookmark = {
      ...savedBookmark,
      id: "bookmark-newer",
      title: "Zeta 文档",
      url: "https://zeta.example.com",
      normalizedUrl: "https://zeta.example.com/",
      createdAt: "2026-08-22T00:00:00.000Z",
      updatedAt: "2026-08-23T00:00:00.000Z",
    };
    renderPage(createStore({ listBookmarks: vi.fn().mockResolvedValue([older, newer]) }));

    await screen.findByRole("heading", { name: "Zeta 文档" });
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent))
      .toEqual(["Zeta 文档", "Alpha 文档"]);

    await user.selectOptions(screen.getByLabelText("书签排序"), "title-asc");
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent))
      .toEqual(["Alpha 文档", "Zeta 文档"]);
  });

  it("renders large bookmark libraries progressively", async () => {
    const user = userEvent.setup();
    const bookmarks = Array.from({ length: 60 }, (_, index): Bookmark => ({
      ...savedBookmark,
      id: `bookmark-${index}`,
      title: `资料 ${String(index).padStart(2, "0")}`,
      url: `https://example.com/${index}`,
      normalizedUrl: `https://example.com/${index}`,
    }));
    renderPage(createStore({ listBookmarks: vi.fn().mockResolvedValue(bookmarks) }));

    await screen.findByRole("heading", { name: "资料 00" });
    expect(document.querySelectorAll(".bookmark-card")).toHaveLength(48);
    const more = screen.getByRole("button", { name: /继续显示/ });
    expect(more).toHaveTextContent("还有 12 条");
    await user.click(more);
    expect(document.querySelectorAll(".bookmark-card")).toHaveLength(60);
    expect(screen.queryByRole("button", { name: /继续显示/ })).not.toBeInTheDocument();
  });

  it("creates a bookmark from the editor", async () => {
    const user = userEvent.setup();
    const repository = createStore({ listBookmarks: vi.fn().mockResolvedValue([]) });
    renderPage(repository);

    await screen.findByRole("heading", { name: "这里还没有书签" });
    await user.click(screen.getByRole("button", { name: "添加书签" }));
    const dialog = screen.getByRole("dialog", { name: "添加书签" });
    await user.type(within(dialog).getByLabelText("网页地址"), "https://example.com/docs");
    await user.type(within(dialog).getByLabelText(/标题/), "Example Docs");
    await user.type(within(dialog).getByLabelText("新建文件夹路径"), "文档");
    await user.type(within(dialog).getByLabelText("搜索或新建书签标签"), "API{Enter}参考{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "保存书签" }));

    await waitFor(() => expect(repository.createBookmark).toHaveBeenCalledWith({
      url: "https://example.com/docs",
      title: "Example Docs",
      description: "",
      faviconUrl: "",
      folderName: "文档",
      tags: ["API", "参考"],
    }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens in the selected browser and copies a bookmark link", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderPage(createStore(), "chrome");

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "打开 PyTorch 文档" }));
    expect(openExternalUrl).toHaveBeenCalledWith("https://pytorch.org/docs", "chrome");
    await user.click(screen.getByRole("button", { name: "复制 PyTorch 文档 的链接" }));
    expect(writeText).toHaveBeenCalledWith("https://pytorch.org/docs");
    expect(screen.getByRole("button", { name: "复制 PyTorch 文档 的链接" })).toHaveTextContent("已复制");
  });

  it("exports the complete bookmark library as browser-compatible HTML", async () => {
    const user = userEvent.setup();
    renderPage(createStore());

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "导出 HTML" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      defaultPath: expect.stringMatching(/^fangcun-bookmarks-\d{8}\.html$/),
      filters: [{ name: "浏览器书签", extensions: ["html"] }],
    })));
    expect(writeTextFile).toHaveBeenCalledWith(
      "/tmp/fangcun-bookmarks.html",
      expect.stringContaining("<!DOCTYPE NETSCAPE-Bookmark-file-1>"),
    );
    expect(screen.getByText("已导出 1 条书签")).toBeInTheDocument();
  });

  it("shows nested bookmarks in the folder view", async () => {
    const user = userEvent.setup();
    const nestedBookmark = { ...savedBookmark, folderId: "folder-papers", folderName: "论文" };
    renderPage(createStore({
      listBookmarks: vi.fn().mockResolvedValue([nestedBookmark]),
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-research", name: "研究", parentId: null },
        { id: "folder-papers", name: "论文", parentId: "folder-research" },
      ]),
    }));

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    const expandResearch = screen.getByRole("button", { name: "展开文件夹 研究" });
    expect(expandResearch).toHaveAttribute("aria-expanded", "false");
    await user.click(expandResearch);
    expect(screen.getByRole("button", { name: "收起文件夹 研究" })).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "查看文件夹 论文" }));
    let breadcrumb = screen.getByRole("navigation", { name: "当前文件夹路径" });
    expect(within(breadcrumb).getByRole("button", { name: "打开全部书签" })).toBeInTheDocument();
    expect(within(breadcrumb).getByRole("button", { name: "打开文件夹 研究" })).toBeInTheDocument();
    expect(within(breadcrumb).getByText("论文")).toHaveAttribute("aria-current", "page");
    const openBookmark = screen.getByRole("button", { name: "打开书签 PyTorch 文档" });
    expect(openBookmark).toBeInTheDocument();
    const bookmarkRow = openBookmark.closest("article");
    expect(bookmarkRow).not.toBeNull();
    const setPointerCapture = vi.fn();
    Object.defineProperty(bookmarkRow!, "setPointerCapture", { configurable: true, value: setPointerCapture });
    await user.click(openBookmark);
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(openExternalUrl).toHaveBeenCalledWith("https://pytorch.org/docs", "system");
    expect(document.querySelector(".bookmark-card")).not.toBeInTheDocument();

    await user.click(within(breadcrumb).getByRole("button", { name: "打开文件夹 研究" }));
    breadcrumb = screen.getByRole("navigation", { name: "当前文件夹路径" });
    expect(within(breadcrumb).getByText("研究")).toHaveAttribute("aria-current", "page");

    await user.click(within(breadcrumb).getByRole("button", { name: "打开全部书签" }));
    breadcrumb = screen.getByRole("navigation", { name: "当前文件夹路径" });
    expect(within(breadcrumb).getByText("全部书签")).toHaveAttribute("aria-current", "page");
  });

  it.each(["folder", "content"])("adds a bookmark to the folder from its %s context menu", async (target) => {
    const user = userEvent.setup();
    const repository = createStore();
    renderPage(repository);
    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    const folder = screen.getByRole("button", { name: "查看文件夹 研究资料" });
    if (target === "content") await user.click(folder);
    fireEvent.contextMenu(target === "folder" ? folder : screen.getByRole("region", { name: "研究资料" }));
    await user.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "在此文件夹添加书签…" }));
    const dialog = screen.getByRole("dialog", { name: "添加书签" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("网页地址")).toHaveFocus();
    await user.type(within(dialog).getByLabelText("网页地址"), "https://example.com/new");
    await user.type(within(dialog).getByLabelText(/标题/), "新书签");
    await user.click(within(dialog).getByRole("button", { name: "保存书签" }));
    await waitFor(() => expect(repository.createBookmark).toHaveBeenCalledWith(expect.objectContaining({ url: "https://example.com/new", folderName: "研究资料" })));
  });

  it("creates a child folder from the folder context menu", async () => {
    const user = userEvent.setup();
    const repository = createStore();
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "查看文件夹 研究资料" }), {
      clientX: 120,
      clientY: 160,
    });

    const menu = screen.getByRole("menu", { name: "研究资料 文件夹操作" });
    await user.click(within(menu).getByRole("menuitem", { name: "新建子文件夹…" }));
    const createDialog = screen.getByRole("dialog", { name: "在 研究资料 中新建文件夹" });
    await user.type(within(createDialog).getByRole("textbox"), "实验");
    await user.click(within(createDialog).getByRole("button", { name: "创建文件夹" }));

    await waitFor(() => expect(repository.createFolder).toHaveBeenCalledWith("实验", "folder-1"));
    expect(screen.queryByRole("dialog", { name: "在 研究资料 中新建文件夹" })).not.toBeInTheDocument();
  });

  it("renames a folder from the folder context menu", async () => {
    const user = userEvent.setup();
    const repository = createStore();
    let fail!: (error: Error) => void;
    vi.mocked(repository.renameFolder).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "查看文件夹 研究资料" }));

    const menu = screen.getByRole("menu", { name: "研究资料 文件夹操作" });
    await user.click(within(menu).getByRole("menuitem", { name: "重命名文件夹…" }));
    const renameDialog = screen.getByRole("dialog", { name: "重命名文件夹 研究资料" });
    const nameInput = within(renameDialog).getByRole("textbox");
    expect(nameInput).toHaveValue("研究资料");
    expect(renameDialog).not.toHaveAttribute("data-unsaved");
    await user.clear(nameInput);
    await user.type(nameInput, "学习资料");
    expect(renameDialog).toHaveAttribute("data-unsaved", "true");
    fireEvent.blur(window);
    fireEvent.resize(window);
    fireEvent.scroll(window);
    expect(nameInput).toBeInTheDocument();
    await user.click(within(renameDialog).getByRole("button", { name: "保存名称" }));
    expect(renameDialog).toHaveAttribute("data-save-pending", "true");
    expect(nameInput).toBeDisabled();
    expect(within(renameDialog).getByRole("button", { name: "取消" })).toBeDisabled();
    fireEvent(renameDialog, new Event("cancel", { cancelable: true }));
    expect(renameDialog).toBeInTheDocument();
    fail(new Error("保存失败"));
    expect(await within(renameDialog).findByRole("alert")).toHaveTextContent("保存失败");
    expect(renameDialog).not.toHaveAttribute("data-save-pending");
    expect(nameInput).toBeEnabled();
    expect(nameInput).toHaveValue("学习资料");
    await user.click(within(renameDialog).getByRole("button", { name: "保存名称" }));

    await waitFor(() => expect(repository.renameFolder).toHaveBeenCalledWith("folder-1", "学习资料"));
    expect(repository.renameFolder).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog", { name: "重命名文件夹 研究资料" })).not.toBeInTheDocument();
  });

  it("asks before discarding a new folder name", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      const user = userEvent.setup();
      const repository = createStore();
      renderPage(repository);
      await screen.findByRole("heading", { name: savedBookmark.title });
      await user.click(screen.getByRole("button", { name: "文件夹视图" }));
      fireEvent.contextMenu(screen.getByRole("button", { name: "查看文件夹 研究资料" }));
      await user.click(screen.getByRole("menuitem", { name: "新建子文件夹…" }));
      const dialog = screen.getByRole("dialog", { name: "在 研究资料 中新建文件夹" });
      const input = within(dialog).getByRole("textbox");
      await user.type(input, "论文资料");
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      expect(input).toHaveValue("论文资料");
      await user.click(within(dialog).getByRole("button", { name: "取消" }));
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(repository.createFolder).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });

  it("opens the existing safe delete flow from the folder context menu", async () => {
    const user = userEvent.setup();
    renderPage(createStore());

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "查看文件夹 研究资料" }));
    await user.click(screen.getByRole("menuitem", { name: "删除文件夹" }));

    const dialog = screen.getByRole("dialog", { name: "删除文件夹？" });
    expect(within(dialog).getByRole("note")).toHaveTextContent("1 条书签");
    expect(within(dialog).getByRole("button", { name: "删除全部内容" })).toBeDisabled();
  });

  it("deletes an empty folder from the folder browser", async () => {
    const user = userEvent.setup();
    const repository = createStore({
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-1", name: "研究资料", parentId: null },
        { id: "folder-empty", name: "空目录", parentId: null },
      ]),
    });
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    await user.click(screen.getByRole("button", { name: "查看文件夹 空目录" }));
    const opener = screen.getByRole("button", { name: "删除文件夹 空目录" });
    await user.click(opener);
    const firstDialog = screen.getByRole("dialog", { name: "删除文件夹？" });
    for (let index = 0; index < 6; index++) {
      expect(firstDialog).toContainElement(document.activeElement as HTMLElement);
      await user.tab({ shift: index >= 3 });
    }
    await user.keyboard("{Escape}");
    expect(opener).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(repository.deleteFolder).not.toHaveBeenCalled();
    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "删除文件夹？" });
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    vi.mocked(repository.deleteFolder).mockRejectedValueOnce(new Error("busy"));
    await user.click(within(dialog).getByRole("button", { name: "删除文件夹" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("无法删除文件夹");
    expect(within(dialog).getByRole("alert")).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "删除文件夹" }));
    await waitFor(() => expect(repository.deleteFolder).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(repository.deleteFolder).toHaveBeenCalledWith("folder-empty"));
  });

  it("requires a checkbox before deleting a folder containing bookmarks or child folders", async () => {
    const user = userEvent.setup();
    const repository = createStore({
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-1", name: "研究资料", parentId: null },
        { id: "folder-child", name: "论文", parentId: "folder-1" },
      ]),
    });
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    await user.click(screen.getByRole("button", { name: "查看文件夹 研究资料" }));
    await user.click(screen.getByRole("button", { name: "删除文件夹 研究资料" }));

    const dialog = screen.getByRole("dialog", { name: "删除文件夹？" });
    expect(within(dialog).getByRole("note")).toHaveTextContent("1 个子文件夹");
    expect(within(dialog).getByRole("note")).toHaveTextContent("1 条书签");
    const deleteButton = within(dialog).getByRole("button", { name: "删除全部内容" });
    expect(deleteButton).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: "我确认删除这个文件夹及其中全部内容" }));
    expect(deleteButton).toBeEnabled();
    await user.click(deleteButton);
    await waitFor(() => expect(repository.deleteFolder).toHaveBeenCalledWith("folder-1"));
  });

  it("moves a bookmark by dragging it onto another folder", async () => {
    const user = userEvent.setup();
    const repository = createStore({
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-1", name: "研究资料", parentId: null },
        { id: "folder-target", name: "归档", parentId: null },
      ]),
    });
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    await user.click(screen.getByRole("button", { name: "查看文件夹 研究资料" }));
    const source = screen.getByLabelText("拖动书签 PyTorch 文档");
    const target = screen.getByRole("button", { name: "查看文件夹 归档" });
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn().mockReturnValue(target) });

    fireEvent.pointerDown(source, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(source, { pointerId: 1, clientX: 20, clientY: 0 });
    fireEvent.pointerUp(source, { pointerId: 1, clientX: 20, clientY: 0 });

    await waitFor(() => expect(repository.moveBookmark).toHaveBeenCalledWith("bookmark-1", "folder-target"));
  });

  it("changes folder hierarchy by dragging one folder onto another", async () => {
    const repository = createStore({
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-1", name: "研究资料", parentId: null },
        { id: "folder-target", name: "归档", parentId: null },
      ]),
    });
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    fireEvent.click(screen.getByRole("button", { name: "文件夹视图" }));
    const source = screen.getByRole("button", { name: "查看文件夹 归档" });
    const target = screen.getByRole("button", { name: "查看文件夹 研究资料" });
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn().mockReturnValue(target) });

    fireEvent.pointerDown(source, { button: 0, pointerId: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(source, { pointerId: 2, clientX: 20, clientY: 0 });
    fireEvent.pointerUp(source, { pointerId: 2, clientX: 20, clientY: 0 });

    await waitFor(() => expect(repository.moveFolder).toHaveBeenCalledWith("folder-target", "folder-1"));
  });

  it("holds a late import until requested without obscuring an open editor", async () => {
    vi.stubGlobal("isTauri", true);
    try {
      const user = userEvent.setup();
      let deliver!: (bytes: Uint8Array) => void;
      vi.mocked(open).mockResolvedValueOnce("/tmp/bookmarks.html");
      vi.mocked(readFile).mockImplementationOnce(() => new Promise(resolve => { deliver = resolve; }));
      const store = createStore();
      renderPage(store);
      await user.click(screen.getByRole("button", { name: "导入 HTML" }));
      await user.click(screen.getByRole("button", { name: "添加书签" }));
      const field = screen.getByLabelText("网页地址");
      await user.type(field, "https://draft.example");
      deliver(new TextEncoder().encode('<DL><DT><A HREF="https://example.com">示例</A></DL>'));
      await waitFor(() => expect(screen.getByRole("button", { name: "导入 HTML" })).toBeEnabled());
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(field).toHaveFocus();
      expect(field).toHaveValue("https://draft.example");
      const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
      await user.keyboard("{Escape}");
      confirm.mockRestore();
      await user.click(await screen.findByRole("button", { name: "继续检查" }));
      expect(await screen.findByRole("dialog", { name: "导入检查" })).toBeVisible();
      expect(store.importBookmarks).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["preview", "cancel", "read-error"] as const)("opens a single native picker on an import link (%s)", async (mode) => {
    vi.stubGlobal("isTauri", true);
    try {
      const path = "/tmp/方寸 测试/浏览器书签.html";
      vi.mocked(open).mockResolvedValueOnce(mode === "cancel" ? null : path);
      if (mode === "preview") {
        vi.mocked(readFile).mockResolvedValueOnce(new TextEncoder().encode('<DL><DT><A HREF="https://example.com">示例</A></DL>'));
      } else if (mode === "read-error") {
        vi.mocked(readFile).mockRejectedValueOnce(new Error(path));
      }
      const repository = createStore();
      renderPage(repository, "system", "/bookmarks?import=1");
      await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ multiple: false, directory: false }));
      if (mode === "preview") {
        const preview = await screen.findByRole("dialog", { name: "导入检查" });
        expect(within(preview).getByRole("checkbox", { name: /联网补全/ })).not.toBeChecked();
        expect(readFile).toHaveBeenCalledWith(path);
        expect(readFile).toHaveBeenCalledTimes(1);
        await userEvent.keyboard("{Escape}");
        expect(screen.getByRole("button", { name: "导入 HTML" })).toHaveFocus();
      } else if (mode === "cancel") {
        expect(readFile).not.toHaveBeenCalled();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      } else {
        expect(await screen.findByRole("alert")).toHaveTextContent("无法读取书签文件");
        expect(screen.queryByText(path)).not.toBeInTheDocument();
        vi.mocked(open).mockResolvedValueOnce(path);
        vi.mocked(readFile).mockResolvedValueOnce(new TextEncoder().encode('<DL><DT><A HREF="https://example.com">重选</A></DL>'));
        await userEvent.click(screen.getByRole("button", { name: "重新选择" }));
        expect(await screen.findByRole("dialog", { name: "导入检查" })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(open).toHaveBeenCalledTimes(2);
        expect(readFile).toHaveBeenCalledTimes(2);
      }
      expect(repository.importBookmarks).not.toHaveBeenCalled();
      expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("explains automatic cleanup and hides duplicate choices when the library has no match", async () => {
    const user = userEvent.setup();
    const repository = createStore({ listBookmarks: vi.fn().mockResolvedValue([]) });
    renderPage(repository);
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
      <DT><H3>研究</H3><DL><p>
        <DT><A HREF="https://example.com/docs">Example</A>
        <DT><A HREF="https://example.com/docs#section">Duplicate</A>
        <DT><A HREF="javascript:alert(1)">Invalid</A>
      </DL></DL>`;

    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "bookmarks.html", { type: "text/html" }));

    const dialog = await screen.findByRole("dialog", { name: "导入检查" });
    expect(within(dialog).getByText("1 条文件内重复将自动去重")).toBeInTheDocument();
    expect(within(dialog).getByText("1 条无效地址将自动跳过")).toBeInTheDocument();
    expect(within(dialog).queryByRole("group", { name: "如何处理资料库中已有的网址？" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "导入 1 条书签" })).toBeEnabled();
  });

  it("只预览有效书签涉及的文件夹，说明空目录不导入", async () => {
    const user = userEvent.setup();
    const store = createStore();
    renderPage(store);
    const html = `<DL>
      <DT><H3>空目录</H3><DL></DL>
      <DT><H3>资料</H3><DD>说明<DL><DT><A HREF="https://example.org/first">课程</A>
        <DT><H3></H3><DL><DT><A HREF="https://example.org/second">文献</A></DL>
      </DL>
    </DL>`;
    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "bookmarks.html", { type: "text/html" }));
    const dialog = await screen.findByRole("dialog", { name: "导入检查" });
    const counts = within(dialog).getByLabelText("导入内容统计");
    expect(counts).toHaveTextContent("2 条有效书签");
    expect(counts).toHaveTextContent("涉及 1 个文件夹（含上级）");
    expect(counts).toHaveTextContent("不导入空文件夹");
    await user.click(within(dialog).getByRole("button", { name: "导入 2 条书签" }));
    expect(store.importBookmarks).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ title: "课程", folderPath: ["资料"] }),
      expect.objectContaining({ title: "文献", folderPath: ["资料"] }),
    ], "skip");
  });

  it("仅有空目录时提示重新选择文件，禁用导入并隐藏联网处理", async () => {
    const user = userEvent.setup();
    const store = createStore();
    renderPage(store);
    const input = screen.getByLabelText("选择 Bookmark HTML 文件") as HTMLInputElement;
    const clickSpy = vi.spyOn(input, "click");
    const html = "<DL><DT><H3>空目录</H3><DL></DL></DL>";
    await user.upload(input, new File([html], "empty.html", { type: "text/html" }));
    const dialog = within(await screen.findByRole("dialog", { name: "导入检查" }));
    expect(dialog.getByLabelText("导入内容统计")).toHaveTextContent("涉及 0 个文件夹");
    expect(dialog.getByText(/请选择含有网页书签的 HTML 文件/)).toBeVisible();
    expect(dialog.queryByRole("checkbox")).toBeNull();
    expect(dialog.getByRole("button", { name: "没有可导入的书签" })).toBeDisabled();
    expect(store.importBookmarks).not.toHaveBeenCalled();

    clickSpy.mockClear();
    await user.click(dialog.getByRole("button", { name: "重新选择文件" }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "导入检查" })).toBeNull();
    clickSpy.mockRestore();
  });

  it.each([1, 30, 31])("imports %i bookmarks locally without visiting sites or contacting AI by default", async (count) => {
    const user = userEvent.setup();
    const store = createStore({
      listBookmarks: vi.fn().mockResolvedValue([]),
      importBookmarks: vi.fn().mockResolvedValue({
        importedCount: count, updatedCount: 0, skippedCount: 0,
        enrichmentTargets: [{ id: "sample", url: "https://example.com/0" }],
      }),
    });
    renderPage(store);
    const links = Array.from({ length: count }, (_, index) =>
      `<DT><A HREF="https://example.com/${index}">示例 ${index}</A>`).join("");

    await user.upload(
      screen.getByLabelText("选择 Bookmark HTML 文件"),
      new File([`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>${links}</DL>`], "bookmarks.html", { type: "text/html" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "导入检查" });
    expect(within(dialog).getByLabelText(/联网补全网页资料/)).not.toBeChecked();
    expect(within(dialog).getByText(new RegExp(`${count} 条书签.*默认关闭`))).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: `导入 ${count} 条书签` }));
    expect(await screen.findByRole("status")).toHaveTextContent(`已导入 ${count} 条`);
    expect(store.importBookmarks).toHaveBeenCalledTimes(1);
    expect(getAiServiceConfig).not.toHaveBeenCalled();
    expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
  });

  it("clears consent when the import is cancelled or remote access is turned off", async () => {
    const user = userEvent.setup();
    renderPage(createStore());
    const file = new File(['<DL><DT><A HREF="https://example.com/docs">资料</A></DL>'], "docs.html", { type: "text/html" });
    const choose = () => user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), file);
    await choose();
    await user.click(await screen.findByLabelText(/联网补全网页资料/));
    await user.click(await screen.findByText(/将网页域名.*测试服务/));
    expect(screen.getByLabelText(/用 AI 生成缺失/)).toBeChecked();
    await user.click(screen.getByLabelText(/联网补全网页资料/));
    expect(screen.queryByLabelText(/用 AI 生成缺失/)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/联网补全网页资料/));
    expect(await screen.findByLabelText(/用 AI 生成缺失/)).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "取消" }));
    await choose();
    expect(await screen.findByLabelText(/联网补全网页资料/)).not.toBeChecked();
    expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
  });

  it("can fill webpage details without AI if a service is unavailable", async () => {
    const user = userEvent.setup();
    vi.mocked(getAiServiceConfig).mockRejectedValueOnce(new Error("unavailable"));
    vi.mocked(fetchBookmarkMetadata).mockResolvedValueOnce({
      title: "网页标题", description: "网页简介", faviconUrl: null, aiEnhanced: false, warning: null,
    });
    const store = createStore({
      importBookmarks: vi.fn().mockResolvedValue({
        importedCount: 1, updatedCount: 0, skippedCount: 0,
        enrichmentTargets: [{ id: "sample", url: "https://example.com/docs" }],
      }),
    });
    renderPage(store);
    const file = new File(['<DL><DT><A HREF="https://example.com/docs">资料</A></DL>'], "docs.html", { type: "text/html" });
    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), file);
    await user.click(await screen.findByLabelText(/联网补全网页资料/));
    expect(await screen.findByText(/未能读取智能服务设置/)).toBeVisible();
    expect(screen.getByLabelText(/用 AI 生成缺失/)).toBeDisabled();
    expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "导入 1 条书签" }));
    await waitFor(() => expect(store.updateBookmarkMetadata).toHaveBeenCalledWith("sample", "网页简介", null));
    expect(fetchBookmarkMetadata).toHaveBeenCalledWith("https://example.com/docs");
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
  });

  it("only offers a duplicate strategy when imported URLs already exist", async () => {
    const user = userEvent.setup();
    const repository = createStore({
      listBookmarks: vi.fn().mockResolvedValue([]),
      countExistingBookmarks: vi.fn().mockResolvedValue(1),
    });
    renderPage(repository);
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="https://example.com/docs">Example</A></DL>`;

    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "bookmarks.html", { type: "text/html" }));

    const dialog = await screen.findByRole("dialog", { name: "导入检查" });
    expect(within(dialog).getByRole("group", { name: "如何处理资料库中已有的网址？" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/保留现有书签/)).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "没有可导入的书签" })).toBeDisabled();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();

    await user.click(within(dialog).getByLabelText(/补全缺失信息/));
    expect(within(dialog).getByRole("button", { name: "补全 1 条已有书签" })).toBeEnabled();
    expect(within(dialog).getByRole("checkbox", { name: /联网补全/ })).not.toBeChecked();
  });

  it("does not ask AI about an existing bookmark that only needs an icon", async () => {
    const user = userEvent.setup();
    const store = createStore({
      listBookmarks: async () => [{ ...savedBookmark, faviconUrl: null }],
      countExistingBookmarks: async () => 1,
      importBookmarks: async () => ({
        importedCount: 0, updatedCount: 1, skippedCount: 0,
        enrichmentTargets: [{ id: savedBookmark.id, url: savedBookmark.url }],
      }),
    });
    renderPage(store);
    await screen.findByRole("heading", { name: savedBookmark.title });
    const file = new File([`<DL><DT><A HREF="${savedBookmark.url}">资料</A></DL>`], "docs.html", { type: "text/html" });
    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), file);
    await user.click(await screen.findByLabelText(/补全缺失信息/));
    await user.click(screen.getByLabelText(/联网补全网页资料/));
    await user.click(await screen.findByText(/将网页域名.*测试服务/));
    expect(screen.getByLabelText(/用 AI 生成缺失/)).toBeChecked();
    await user.click(screen.getByRole("button", { name: "补全 1 条已有书签" }));
    await waitFor(() => expect(fetchBookmarkMetadata).toHaveBeenCalledWith(savedBookmark.url));
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
  });

  it("keeps imported titles while filling descriptions and favicons in the background", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(fetchImportBookmarkMetadata).mockResolvedValueOnce({
      title: null,
      description: "AI 生成的页面用途简介。",
      faviconUrl: "https://example.com/favicon.ico",
      aiEnhanced: true,
      warning: null,
    });
    const repository = createStore({
      updateBookmarkMetadata: vi.fn().mockReturnValue(pending),
      listBookmarks: vi.fn().mockResolvedValue([]),
      importBookmarks: vi.fn().mockResolvedValue({
        importedCount: 1,
        updatedCount: 0,
        skippedCount: 0,
        enrichmentTargets: [{ id: "imported-1", url: "https://example.com/docs" }],
      }),
    });
    renderPage(repository);
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="https://example.com/docs">HTML 原标题</A></DL>`;

    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "bookmarks.html", { type: "text/html" }));
    const dialog = await screen.findByRole("dialog", { name: "导入检查" });
    await user.click(within(dialog).getByLabelText(/联网补全网页资料/));
    const ai = within(dialog).getByLabelText(/用 AI 生成缺失/);
    expect(ai).not.toBeChecked();
    expect(await within(dialog).findByText(/域名、标题、简介和正文片段.*测试服务.*model.example.*费用/)).toBeVisible();
    await user.click(ai);
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "导入 1 条书签" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("正在补全简介与图标地址 0/1"));
    finish();

    await waitFor(() => expect(repository.updateBookmarkMetadata).toHaveBeenCalledWith(
      "imported-1",
      "AI 生成的页面用途简介。",
      "https://example.com/favicon.ico",
    ));
    expect(repository.updateBookmark).not.toHaveBeenCalled();
    expect(fetchImportBookmarkMetadata).toHaveBeenCalledWith("https://example.com/docs", {
      name: "测试服务", endpoint: "https://model.example/v1",
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("标题保留 HTML 原文"));
    expect(screen.getByRole("status")).toHaveTextContent("已为 1 条书签补全简介或图标地址");
  });

  it("lets users inspect an import without including skipped duplicates", async () => {
    const user = userEvent.setup();
    const imported = { ...savedBookmark, id: "new", title: "新资料", normalizedUrl: "https://example.com/docs", url: "https://example.com/docs" };
    const store = createStore({
      listBookmarks: vi.fn().mockResolvedValueOnce([savedBookmark]).mockResolvedValue([savedBookmark, imported]),
      countExistingBookmarks: async () => 1,
      importBookmarks: async () => ({ importedCount: 1, updatedCount: 0, skippedCount: 1, enrichmentTargets: [] }),
    });
    renderPage(store);
    await screen.findByRole("heading", { name: savedBookmark.title });
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="${savedBookmark.url}">已有</A><DT><A HREF="${imported.url}">新资料</A></DL>`;
    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "bookmarks.html", { type: "text/html" }));
    const dialog = await screen.findByRole("dialog", { name: "导入检查" });
    expect(within(dialog).getByText(/本次 1 条书签仅在本机导入/)).toBeVisible();
    await user.click(within(dialog).getByLabelText(/补全缺失信息/));
    expect(within(dialog).getByText(/本次 2 条书签仅在本机导入/)).toBeVisible();
    await user.click(within(dialog).getByLabelText(/保留现有书签/));
    await user.click(within(dialog).getByRole("button", { name: "导入 1 条书签" }));
    await user.click(await screen.findByRole("button", { name: "查看本次导入" }));
    expect(screen.queryByRole("heading", { name: savedBookmark.title })).toBeNull();
    expect(screen.getByRole("heading", { name: "新资料" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(screen.getByRole("heading", { name: savedBookmark.title })).toBeVisible();
  });

  it("零有效链接时隐藏联网选项、零网络请求并支持从弹窗直接重新选文件", async () => {
    vi.stubGlobal("isTauri", true);
    try {
      const user = userEvent.setup();
      const store = createStore({
        listBookmarks: vi.fn().mockResolvedValue([]),
        importBookmarks: vi.fn().mockResolvedValue({
          importedCount: 1, updatedCount: 0, skippedCount: 0, enrichmentTargets: [],
        }),
      });
      vi.mocked(open)
        .mockResolvedValueOnce("/tmp/invalid-only.html")
        .mockResolvedValueOnce("/tmp/valid.html");
      vi.mocked(readFile)
        .mockResolvedValueOnce(new TextEncoder().encode('<DL><DT><A HREF="ftp://example.org">旧协议</A><DT><A HREF="javascript:alert(1)">脚本</A></DL>'))
        .mockResolvedValueOnce(new TextEncoder().encode('<DL><DT><A HREF="https://example.org/new">新书签</A></DL>'));
      renderPage(store);
      await user.click(await screen.findByRole("button", { name: "导入 HTML" }));

      const emptyDialog = within(await screen.findByRole("dialog", { name: "导入检查" }));
      expect(emptyDialog.getByLabelText("导入内容统计")).toHaveTextContent("0 条有效书签");
      expect(emptyDialog.getByText("请选择含有网页书签的 HTML 文件。")).toBeVisible();
      expect(emptyDialog.queryByRole("checkbox")).toBeNull();
      expect(emptyDialog.queryByRole("group", { name: "导入后处理" })).toBeNull();
      expect(emptyDialog.getByRole("button", { name: "没有可导入的书签" })).toBeDisabled();
      expect(getAiServiceConfig).not.toHaveBeenCalled();
      expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
      expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
      expect(store.importBookmarks).not.toHaveBeenCalled();

      await user.click(emptyDialog.getByRole("button", { name: "重新选择文件" }));
      const nextDialog = within(await screen.findByRole("dialog", { name: "导入检查" }));
      expect(open).toHaveBeenCalledTimes(2);
      expect(nextDialog.getByText(/本次 1 条书签仅在本机导入/)).toBeVisible();
      expect(nextDialog.getByRole("checkbox", { name: /联网补全/ })).not.toBeChecked();
      await user.click(nextDialog.getByRole("button", { name: "导入 1 条书签" }));
      expect(store.importBookmarks).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ url: "https://example.org/new", title: "新书签" }),
      ], "skip");
      expect(getAiServiceConfig).not.toHaveBeenCalled();
      expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
      expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("全重复跳过时显示可执行提示、支持重选文件，切回跳过后清除联网与 AI 授权", async () => {
    vi.stubGlobal("isTauri", true);
    try {
      const user = userEvent.setup();
      const store = createStore({
        countExistingBookmarks: vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(0),
      });
      vi.mocked(open)
        .mockResolvedValueOnce("/tmp/all-dup.html")
        .mockResolvedValueOnce("/tmp/fresh.html");
      vi.mocked(readFile)
        .mockResolvedValueOnce(new TextEncoder().encode(
          '<DL><DT><A HREF="https://example.org/a">A</A><DT><A HREF="https://example.org/b">B</A></DL>',
        ))
        .mockResolvedValueOnce(new TextEncoder().encode(
          '<DL><DT><A HREF="https://example.org/c">C</A></DL>',
        ));
      renderPage(store);
      await user.click(await screen.findByRole("button", { name: "导入 HTML" }));

      const dialog = within(await screen.findByRole("dialog", { name: "导入检查" }));
      expect(dialog.getByText(/均已在资料库中.*补全缺失信息.*重新选择文件/)).toBeVisible();
      expect(dialog.queryByRole("checkbox")).toBeNull();
      expect(dialog.getByRole("button", { name: "没有可导入的书签" })).toBeDisabled();
      expect(dialog.getByRole("button", { name: "重新选择文件" })).toBeEnabled();
      expect(getAiServiceConfig).not.toHaveBeenCalled();

      await user.click(dialog.getByLabelText(/补全缺失信息/));
      expect(dialog.queryByRole("button", { name: "重新选择文件" })).toBeNull();
      expect(dialog.getByRole("button", { name: "补全 2 条已有书签" })).toBeEnabled();
      expect(dialog.getByText(/本次 2 条书签仅在本机导入/)).toBeVisible();
      await user.click(dialog.getByRole("checkbox", { name: /联网补全/ }));
      expect(dialog.getByText(/确认后将最多联网补全本次 2 条书签/)).toBeVisible();
      const aiBox = dialog.getByRole("checkbox", { name: /用 AI 生成缺失/ });
      expect(aiBox).not.toBeChecked();
      await waitFor(() => expect(aiBox).toBeEnabled());
      expect(dialog.getByText(/本次最多 2 条：将网页域名、标题、简介和正文片段发送给 测试服务（model\.example）/)).toBeVisible();
      await user.click(aiBox);
      expect(aiBox).toBeChecked();

      await user.click(dialog.getByLabelText(/保留现有书签/));
      expect(dialog.queryByRole("checkbox")).toBeNull();
      expect(dialog.getByText(/均已在资料库中.*补全缺失信息.*重新选择文件/)).toBeVisible();
      expect(dialog.getByRole("button", { name: "没有可导入的书签" })).toBeDisabled();

      await user.click(dialog.getByLabelText(/补全缺失信息/));
      expect(dialog.getByRole("checkbox", { name: /联网补全/ })).not.toBeChecked();
      expect(dialog.queryByRole("checkbox", { name: /用 AI 生成缺失/ })).toBeNull();
      expect(dialog.getByText(/本次 2 条书签仅在本机导入/)).toBeVisible();

      await user.click(dialog.getByLabelText(/保留现有书签/));
      await user.click(dialog.getByRole("button", { name: "重新选择文件" }));
      const nextDialog = within(await screen.findByRole("dialog", { name: "导入检查" }));
      expect(nextDialog.getByRole("button", { name: "导入 1 条书签" })).toBeEnabled();
      expect(nextDialog.getByRole("checkbox", { name: /联网补全/ })).not.toBeChecked();
      expect(store.importBookmarks).not.toHaveBeenCalled();
      expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
      expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["skip", "fill"] as const)("部分重复反复切换策略后，显示数、联网与 AI 发送范围和实际执行条数一致（%s）", async (finalStrategy) => {
    const user = userEvent.setup();
    const existingWithoutDesc: Bookmark = { ...savedBookmark, description: "", faviconUrl: null };
    const newUrl1 = "https://example.org/new-1";
    const newUrl2 = "https://example.org/new-2";
    const importBookmarks = vi.fn().mockImplementation(async (_items, strategy) => {
      if (strategy === "skip") {
        return {
          importedCount: 2, updatedCount: 0, skippedCount: 1,
          enrichmentTargets: [
            { id: "new-1", url: newUrl1 },
            { id: "new-2", url: newUrl2 },
          ],
        };
      }
      return {
        importedCount: 2, updatedCount: 1, skippedCount: 0,
        enrichmentTargets: [
          { id: existingWithoutDesc.id, url: existingWithoutDesc.url },
          { id: "new-1", url: newUrl1 },
          { id: "new-2", url: newUrl2 },
        ],
      };
    });
    vi.mocked(fetchImportBookmarkMetadata).mockResolvedValue({
      title: null, description: "AI 简介", faviconUrl: null, aiEnhanced: true, warning: null,
    });
    const store = createStore({
      listBookmarks: vi.fn().mockResolvedValue([existingWithoutDesc]),
      countExistingBookmarks: vi.fn().mockResolvedValue(1),
      importBookmarks,
    });
    renderPage(store);
    await screen.findByRole("heading", { name: existingWithoutDesc.title });

    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>
      <DT><A HREF="${existingWithoutDesc.url}">已有</A>
      <DT><A HREF="${newUrl1}">新资料一</A>
      <DT><A HREF="${newUrl2}">新资料二</A>
    </DL>`;
    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "partial.html", { type: "text/html" }));
    const dialog = within(await screen.findByRole("dialog", { name: "导入检查" }));

    expect(dialog.getByText(/本次 2 条书签仅在本机导入/)).toBeVisible();
    expect(dialog.getByRole("button", { name: "导入 2 条书签" })).toBeEnabled();

    await user.click(dialog.getByLabelText(/补全缺失信息/));
    expect(dialog.getByText(/本次 3 条书签仅在本机导入/)).toBeVisible();
    expect(dialog.getByRole("button", { name: "导入 2 条并补全 1 条" })).toBeEnabled();

    await user.click(dialog.getByLabelText(/保留现有书签/));
    expect(dialog.getByText(/本次 2 条书签仅在本机导入/)).toBeVisible();
    expect(dialog.getByRole("button", { name: "导入 2 条书签" })).toBeEnabled();

    await user.click(dialog.getByRole("checkbox", { name: /联网补全/ }));
    expect(dialog.getByText(/确认后将最多联网补全本次 2 条书签/)).toBeVisible();
    const aiBox = dialog.getByRole("checkbox", { name: /用 AI 生成缺失/ });
    await waitFor(() => expect(aiBox).toBeEnabled());
    expect(dialog.getByText(/本次最多 2 条：将网页域名、标题、简介和正文片段发送给 测试服务（model\.example）/)).toBeVisible();
    await user.click(aiBox);

    await user.click(dialog.getByLabelText(/补全缺失信息/));
    expect(dialog.getByRole("button", { name: "导入 2 条并补全 1 条" })).toBeEnabled();
    expect(dialog.getByText(/确认后将最多联网补全本次 3 条书签/)).toBeVisible();
    expect(dialog.getByText(/本次最多 3 条：将网页域名、标题、简介和正文片段发送给 测试服务（model\.example）/)).toBeVisible();

    await user.click(dialog.getByLabelText(/保留现有书签/));
    expect(dialog.getByRole("button", { name: "导入 2 条书签" })).toBeEnabled();
    expect(dialog.getByText(/确认后将最多联网补全本次 2 条书签/)).toBeVisible();
    expect(dialog.getByText(/本次最多 2 条：将网页域名、标题、简介和正文片段发送给 测试服务（model\.example）/)).toBeVisible();

    if (finalStrategy === "fill") {
      await user.click(dialog.getByLabelText(/补全缺失信息/));
    }

    expect(getAiServiceConfig).toHaveBeenCalledTimes(1);
    expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();

    const expectedCount = finalStrategy === "fill" ? 3 : 2;
    const submitLabel = finalStrategy === "fill" ? "导入 2 条并补全 1 条" : "导入 2 条书签";
    await user.click(dialog.getByRole("button", { name: submitLabel }));

    await waitFor(() => expect(importBookmarks).toHaveBeenCalledTimes(1));
    expect(importBookmarks).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ url: existingWithoutDesc.url }),
      expect.objectContaining({ url: newUrl1 }),
      expect.objectContaining({ url: newUrl2 }),
    ]), finalStrategy);
    expect(importBookmarks.mock.calls[0][0]).toHaveLength(3);

    await waitFor(() => expect(fetchImportBookmarkMetadata).toHaveBeenCalledTimes(expectedCount));
    const fetchedUrls = vi.mocked(fetchImportBookmarkMetadata).mock.calls.map(([url]) => url);
    if (finalStrategy === "skip") {
      expect(fetchedUrls).toEqual([newUrl1, newUrl2]);
    } else {
      expect(fetchedUrls).toEqual([existingWithoutDesc.url, newUrl1, newUrl2]);
    }
    expect(fetchBookmarkMetadata).not.toHaveBeenCalled();
  });

  it("无法核对 AI 接收地址时禁用 AI 选项，仍可仅用网页资料补全", async () => {
    const user = userEvent.setup();
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({
      configured: true,
      provider: "custom",
      displayName: "测试服务",
      baseUrl: "https://user:secret@model.example/v1",
      model: "sample",
    });
    vi.mocked(fetchBookmarkMetadata).mockResolvedValueOnce({
      title: null, description: "网页简介", faviconUrl: null, aiEnhanced: false, warning: null,
    });
    const store = createStore({
      importBookmarks: vi.fn().mockResolvedValue({
        importedCount: 1, updatedCount: 0, skippedCount: 0,
        enrichmentTargets: [{ id: "new-1", url: "https://example.org/docs" }],
      }),
    });
    renderPage(store);
    const html = '<DL><DT><A HREF="https://example.org/docs">文档</A></DL>';
    await user.upload(screen.getByLabelText("选择 Bookmark HTML 文件"), new File([html], "docs.html", { type: "text/html" }));
    const dialog = within(await screen.findByRole("dialog", { name: "导入检查" }));
    await user.click(dialog.getByRole("checkbox", { name: /联网补全/ }));
    expect(await dialog.findByText(/无法核对接收服务/)).toBeVisible();
    expect(dialog.getByRole("checkbox", { name: /用 AI 生成缺失/ })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "导入 1 条书签" }));
    await waitFor(() => expect(fetchBookmarkMetadata).toHaveBeenCalledExactlyOnceWith("https://example.org/docs"));
    expect(fetchImportBookmarkMetadata).not.toHaveBeenCalled();
  });

  it("shows a field-level error for unsupported URLs", async () => {
    const user = userEvent.setup();
    const repository = createStore();
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "添加书签" }));
    const dialog = screen.getByRole("dialog", { name: "添加书签" });
    await user.type(within(dialog).getByLabelText("网页地址"), "ftp://example.com");
    await user.click(within(dialog).getByRole("button", { name: "保存书签" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("只支持 http 或 https");
    expect(repository.createBookmark).not.toHaveBeenCalled();
  });

  it("桌面确认窗口等待和取消时均不删除书签", async () => {
    const user = userEvent.setup();
    const repository = createStore();
    let decide!: (answer: boolean) => void;
    const confirm = vi.spyOn(window, "confirm").mockImplementationOnce(() =>
      new Promise<boolean>(resolve => { decide = resolve; }) as unknown as boolean);
    renderPage(repository);
    const remove = await screen.findByRole("button", { name: "删除 PyTorch 文档" });
    await user.click(remove);
    expect(confirm).toHaveBeenCalledOnce();
    expect(repository.deleteBookmark).not.toHaveBeenCalled();
    decide(false);
    await user.tab();
    expect(repository.deleteBookmark).not.toHaveBeenCalled();
    expect(remove).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("edits and deletes an existing bookmark after confirmation", async () => {
    const user = userEvent.setup();
    const repository = createStore();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "编辑 PyTorch 文档" }));
    const dialog = screen.getByRole("dialog", { name: "编辑书签" });
    const title = within(dialog).getByLabelText(/标题/);
    await user.clear(title);
    await user.type(title, "PyTorch API");
    await user.click(within(dialog).getByRole("button", { name: "保存书签" }));
    await waitFor(() => expect(repository.updateBookmark).toHaveBeenCalledWith(
      "bookmark-1",
      expect.objectContaining({ title: "PyTorch API" }),
    ));

    await user.click(screen.getByRole("button", { name: "删除 PyTorch 文档" }));
    expect(confirm).toHaveBeenCalledWith("删除书签“PyTorch 文档”？此操作无法撤销。");
    await waitFor(() => expect(repository.deleteBookmark).toHaveBeenCalledWith("bookmark-1"));
    confirm.mockRestore();
  });

  it("pins a bookmark into the top quick strip and allows unpinning", async () => {
    const user = userEvent.setup();
    const setBookmarkPinned = vi.fn().mockResolvedValue(undefined);
    const repository = createStore({ setBookmarkPinned });
    renderPage(repository);

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByRole("button", { name: "置顶 PyTorch 文档" }));

    await waitFor(() => expect(setBookmarkPinned).toHaveBeenCalledWith("bookmark-1", true));
    const pinnedStrip = await screen.findByRole("region", { name: "常用置顶" });
    expect(within(pinnedStrip).getByText("PyTorch 文档")).toBeInTheDocument();

    await user.click(within(pinnedStrip).getByRole("button", { name: "从置顶移除 PyTorch 文档" }));
    await waitFor(() => expect(setBookmarkPinned).toHaveBeenLastCalledWith("bookmark-1", false));
  });

  it("shares the selected folder between the scope picker and directory without two competing selectors", async () => {
    const user = userEvent.setup();
    const paperBookmark: Bookmark = { ...savedBookmark, id: "bookmark-paper", folderId: "folder-papers", folderName: "论文" };
    const toolBookmark: Bookmark = {
      ...savedBookmark,
      id: "bookmark-tool",
      title: "工具网站",
      url: "https://tools.example.com",
      normalizedUrl: "https://tools.example.com/",
      folderId: "folder-tools",
      folderName: "常用工具",
    };
    renderPage(createStore({
      listBookmarks: vi.fn().mockResolvedValue([paperBookmark, toolBookmark]),
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-research", name: "研究", parentId: null },
        { id: "folder-papers", name: "论文", parentId: "folder-research" },
        { id: "folder-tools", name: "常用工具", parentId: null },
      ]),
    }));

    await screen.findByRole("heading", { name: "PyTorch 文档" });
    await user.click(screen.getByLabelText("按文件夹筛选"));
    await user.click(screen.getByRole("button", { name: "展开文件夹 研究" }));
    await user.click(screen.getByRole("treeitem", { name: "论文" }));
    expect(screen.getByLabelText("按文件夹筛选")).toHaveTextContent("论文");
    expect(screen.queryByText("工具网站")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    expect(screen.queryByLabelText("按文件夹筛选")).not.toBeInTheDocument();

    const breadcrumb = screen.getByRole("navigation", { name: "当前文件夹路径" });
    expect(within(breadcrumb).getByText("论文")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "收起文件夹 研究" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "查看文件夹 常用工具" })).toHaveTextContent("1");

    await user.click(within(breadcrumb).getByRole("button", { name: "打开全部书签" }));
    await user.click(screen.getByRole("button", { name: "切换到列表视图" }));
    expect(screen.getByLabelText("按文件夹筛选")).toHaveTextContent("全部书签");
    expect(screen.getByText("工具网站")).toBeVisible();
  });

  it("keeps unfiled scoped through directory and cards without hiding the rest of the tree", async () => {
    const user = userEvent.setup();
    const unfiled = { ...savedBookmark, id: "later", title: "待整理", folderId: null, folderName: null };
    renderPage(createStore({ listBookmarks: async () => [unfiled, savedBookmark] }), "system", "/bookmarks?unfiled=1");
    await screen.findByText("待整理");
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    expect(screen.getByRole("button", { name: "查看未归档" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "查看全部书签" })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "查看文件夹 研究资料" })).toHaveTextContent("1");
    expect(screen.queryByRole("button", { name: "打开文件夹 研究资料" })).toBeNull();
    expect(screen.getByRole("button", { name: "打开书签 待整理" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "切换到卡片视图" }));
    expect(screen.getByLabelText("按文件夹筛选")).toHaveTextContent("未归档");
    expect(screen.queryByText(savedBookmark.title)).toBeNull();
  });

  it("counts search results before applying the folder scope and distinguishes duplicate leaf names", async () => {
    const user = userEvent.setup();
    const folders = [
      { id: "work", name: "工作", parentId: null },
      { id: "school", name: "学校", parentId: null },
      { id: "a", name: "邮箱", parentId: "work" },
      { id: "b", name: "邮箱", parentId: "school" },
      { id: "other", name: "其他", parentId: null },
    ];
    const bookmarks = ["a", "a", "b", "other"].map((folderId, index) => ({
      ...savedBookmark, id: String(index), folderId, folderName: folders.find(f => f.id === folderId)!.name,
      title: index === 3 ? "参考文献" : "Mail " + index,
    }));
    renderPage(createStore({ listBookmarks: async () => bookmarks, listFolders: async () => folders }));
    await screen.findByText("4 条资料");
    const search = screen.getByRole("searchbox", { name: "搜索书签" });
    await user.type(search, "Mail");
    const trigger = screen.getByLabelText("按文件夹筛选");
    await user.click(trigger);
    expect(screen.getByRole("treeitem", { name: "工作" })).toHaveTextContent("2");
    expect(screen.getByRole("treeitem", { name: "学校" })).toHaveTextContent("1");
    expect(screen.queryByRole("treeitem", { name: "其他" })).toBeNull();
    const input = screen.getByRole("combobox", { name: "搜索文件夹" });
    expect(input).toHaveFocus();
    await user.type(input, "邮箱");
    const matches = screen.getAllByRole("treeitem", { name: "邮箱" });
    expect(matches[0]).toHaveTextContent("工作");
    expect(matches[1]).toHaveTextContent("学校");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("title", "学校 / 邮箱");
    expect(search).toHaveValue("Mail");
    expect(screen.getByText("1 条资料")).toBeVisible();
    await user.click(trigger);
    expect(screen.getByRole("treeitem", { name: "全部书签" })).toHaveTextContent("3");
    await user.click(screen.getByRole("treeitem", { name: "工作" }));
    expect(screen.getByText("2 条资料")).toBeVisible();
    await user.click(trigger);
    await user.keyboard("不存在");
    expect(screen.getByText("没有匹配的文件夹")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent("工作");
  });

  it("navigates collapsed folders by keyboard and restores the path without stale secondary selection", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem("fangcun:bookmarks:folder-selection", JSON.stringify("folder-1"));
    const repo = createStore({ listFolders: async () => [
      { id: "root", name: "项目", parentId: null },
      { id: "folder-1", name: "研究资料", parentId: "root" },
    ] });
    const first = renderPage(repo);
    await screen.findByText(savedBookmark.title);
    const trigger = screen.getByLabelText("按文件夹筛选");
    expect(trigger).toHaveTextContent("全部书签");
    await user.click(trigger);
    expect(screen.queryByRole("treeitem", { name: "研究资料" })).toBeNull();
    await user.keyboard("{End}{ArrowRight}{ArrowRight}{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("treeitem", { name: "项目" })).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{ArrowRight}{ArrowRight}{Enter}");
    expect(trigger).toHaveTextContent("研究资料");
    await user.click(trigger);
    await user.click(screen.getByRole("searchbox", { name: "搜索书签" }));
    expect(screen.queryByRole("tree")).toBeNull();
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    first.unmount();
    renderPage(repo);
    expect(await screen.findByRole("button", { name: "查看文件夹 研究资料" })).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "查看文件夹 项目" }));
    await user.click(screen.getByRole("button", { name: "切换到卡片视图" }));
    expect(screen.getByLabelText("按文件夹筛选")).toHaveTextContent("项目");
  });

  it("surfaces nested search matches and applies sorting inside the folder view", async () => {
    const user = userEvent.setup();
    const zetaNested: Bookmark = {
      ...savedBookmark,
      id: "bookmark-zeta",
      title: "Zeta 论文",
      url: "https://zeta.example.com",
      normalizedUrl: "https://zeta.example.com/",
      folderId: "folder-papers",
      folderName: "论文",
      updatedAt: "2026-08-23T00:00:00.000Z",
    };
    const alphaNested: Bookmark = {
      ...savedBookmark,
      id: "bookmark-alpha",
      title: "Alpha 论文",
      url: "https://alpha.example.com",
      normalizedUrl: "https://alpha.example.com/",
      folderId: "folder-papers",
      folderName: "论文",
      updatedAt: "2026-08-20T00:00:00.000Z",
    };
    renderPage(createStore({
      listBookmarks: vi.fn().mockResolvedValue([alphaNested, zetaNested]),
      listFolders: vi.fn().mockResolvedValue([
        { id: "folder-research", name: "研究", parentId: null },
        { id: "folder-papers", name: "论文", parentId: "folder-research" },
      ]),
    }));

    await screen.findByRole("heading", { name: "Zeta 论文" });
    await user.click(screen.getByRole("button", { name: "文件夹视图" }));
    await user.type(screen.getByRole("searchbox", { name: "搜索书签" }), "论文");

    const browser = screen.getByRole("region", { name: "全部书签" });
    expect(within(browser).getByRole("button", { name: "打开书签 Zeta 论文" })).toBeInTheDocument();
    expect(within(browser).getByRole("button", { name: "打开书签 Alpha 论文" })).toBeInTheDocument();
    expect(within(browser).getAllByText("研究 / 论文")).toHaveLength(2);

    const getRowOrder = () => within(browser)
      .getAllByRole("article")
      .map((row) => row.querySelector(".bookmark-folder-link-title")?.textContent);
    expect(getRowOrder()).toEqual(["Zeta 论文", "Alpha 论文"]);

    await user.selectOptions(screen.getByLabelText("书签排序"), "title-asc");
    expect(getRowOrder()).toEqual(["Alpha 论文", "Zeta 论文"]);
  });

  it("handles 5,000 unfiled bookmarks with deterministic order and progressive batching across filter/clear and folder view", async () => {
    const baseTime = Date.parse("2026-08-21T00:00:00.000Z");
    const bookmarks: Bookmark[] = Array.from({ length: 5000 }, (_, index) => {
      const stamp = new Date(baseTime - index * 60_000).toISOString();
      const title = index < 5
        ? `PyTorch 精选 ${String(index).padStart(2, "0")}`
        : `未归档资料 ${String(index).padStart(4, "0")}`;
      return {
        ...savedBookmark,
        id: `unfiled-${index}`,
        url: `https://example.org/item/${index}`,
        normalizedUrl: `https://example.org/item/${index}`,
        title,
        description: `第 ${index} 条未归档书签`,
        folderId: null,
        folderName: null,
        tags: [],
        createdAt: stamp,
        updatedAt: stamp,
      };
    });

    const { container } = renderPage(createStore({
      listBookmarks: vi.fn().mockResolvedValue(bookmarks),
      listFolders: vi.fn().mockResolvedValue([]),
    }));

    await screen.findByText("5000 条资料");
    const header = container.querySelector<HTMLElement>(".bookmarks-header")!;
    const toolbar = container.querySelector<HTMLElement>(".bookmark-toolbar")!;
    const loadMore = () => container.querySelector<HTMLButtonElement>(".bookmark-load-more");
    const cardTitles = () => Array.from(container.querySelectorAll(".bookmark-card h2"), (el) => el.textContent);
    const folderRowTitles = () => Array.from(container.querySelectorAll(".bookmark-folder-link-title"), (el) => el.textContent);

    expect(container.querySelectorAll(".bookmark-card")).toHaveLength(48);
    expect(cardTitles().slice(0, 6)).toEqual([
      "PyTorch 精选 00",
      "PyTorch 精选 01",
      "PyTorch 精选 02",
      "PyTorch 精选 03",
      "PyTorch 精选 04",
      "未归档资料 0005",
    ]);

    expect(loadMore()).toHaveTextContent("继续显示 还有 4952 条");
    fireEvent.click(loadMore()!);
    expect(container.querySelectorAll(".bookmark-card")).toHaveLength(96);
    expect(loadMore()).toHaveTextContent("继续显示 还有 4904 条");

    const searchBox = within(toolbar).getByRole("searchbox", { name: "搜索书签" });
    fireEvent.change(searchBox, { target: { value: "PyTorch 精选" } });
    expect(within(header).getByText("5 条资料")).toBeInTheDocument();
    expect(container.querySelectorAll(".bookmark-card")).toHaveLength(5);
    expect(cardTitles()).toEqual([
      "PyTorch 精选 00",
      "PyTorch 精选 01",
      "PyTorch 精选 02",
      "PyTorch 精选 03",
      "PyTorch 精选 04",
    ]);
    expect(loadMore()).toBeNull();

    fireEvent.click(within(header).getByRole("button", { name: "清除筛选" }));
    expect(within(header).getByText("5000 条资料")).toBeInTheDocument();
    expect(container.querySelectorAll(".bookmark-card")).toHaveLength(48);
    expect(cardTitles().slice(0, 6)).toEqual([
      "PyTorch 精选 00",
      "PyTorch 精选 01",
      "PyTorch 精选 02",
      "PyTorch 精选 03",
      "PyTorch 精选 04",
      "未归档资料 0005",
    ]);
    expect(loadMore()).toHaveTextContent("继续显示 还有 4952 条");

    fireEvent.click(within(toolbar).getByRole("button", { name: "文件夹视图" }));
    const sidebar = container.querySelector<HTMLElement>(".bookmark-folder-sidebar")!;
    const browserMeta = container.querySelector<HTMLElement>(".bookmark-folder-browser-meta")!;
    expect(within(sidebar).getByRole("button", { name: "查看全部书签" })).toHaveTextContent("5000");
    expect(browserMeta).toHaveTextContent("0 个文件夹 · 5000 条链接");
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(48);
    expect(folderRowTitles().slice(0, 6)).toEqual([
      "PyTorch 精选 00",
      "PyTorch 精选 01",
      "PyTorch 精选 02",
      "PyTorch 精选 03",
      "PyTorch 精选 04",
      "未归档资料 0005",
    ]);
    expect(loadMore()).toHaveTextContent("继续显示 还有 4952 条");

    fireEvent.click(loadMore()!);
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(96);
    expect(loadMore()).toHaveTextContent("继续显示 还有 4904 条");

    fireEvent.change(searchBox, { target: { value: "PyTorch 精选" } });
    expect(browserMeta).toHaveTextContent("0 个文件夹 · 5 条链接");
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(5);
    expect(folderRowTitles()).toEqual([
      "PyTorch 精选 00",
      "PyTorch 精选 01",
      "PyTorch 精选 02",
      "PyTorch 精选 03",
      "PyTorch 精选 04",
    ]);
    expect(loadMore()).toBeNull();

    fireEvent.click(within(header).getByRole("button", { name: "清除筛选" }));
    expect(browserMeta).toHaveTextContent("0 个文件夹 · 5000 条链接");
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(48);
    expect(loadMore()).toHaveTextContent("继续显示 还有 4952 条");
  });

  it("preserves nested multi-folder grouping, counts, domain sorting, and batching under filter and clear", async () => {
    const baseTime = Date.parse("2026-08-21T00:00:00.000Z");
    const folders = [
      { id: "folder-a", name: "研究 A", parentId: null },
      { id: "folder-a1", name: "子目录 A1", parentId: "folder-a" },
      { id: "folder-a2", name: "孙目录 A2", parentId: "folder-a1" },
      { id: "folder-b", name: "参考 B", parentId: null },
    ];
    const makeBookmark = (
      index: number,
      folderId: string | null,
      folderName: string | null,
      domain: string,
      title = `条目 ${String(index).padStart(3, "0")}`,
    ): Bookmark => {
      const stamp = new Date(baseTime - index * 60_000).toISOString();
      return {
        ...savedBookmark,
        id: `multi-${index}`,
        url: `https://${domain}/doc/${index}`,
        normalizedUrl: `https://${domain}/doc/${index}`,
        title,
        description: `说明 ${index}`,
        folderId,
        folderName,
        tags: [],
        createdAt: stamp,
        updatedAt: stamp,
      };
    };

    const bookmarks: Bookmark[] = [];
    for (let i = 0; i < 60; i += 1) {
      bookmarks.push(makeBookmark(bookmarks.length, "folder-a", "研究 A", i % 2 === 0 ? "zeta.example" : "beta.example"));
    }
    for (let i = 0; i < 30; i += 1) {
      bookmarks.push(makeBookmark(bookmarks.length, "folder-a1", "子目录 A1", "gamma.example"));
    }
    for (let i = 0; i < 20; i += 1) {
      bookmarks.push(makeBookmark(
        bookmarks.length,
        "folder-a2",
        "孙目录 A2",
        "alpha.example",
        i === 0 ? "唯一深层论文" : `深层条目 ${String(i).padStart(2, "0")}`,
      ));
    }
    for (let i = 0; i < 25; i += 1) {
      bookmarks.push(makeBookmark(bookmarks.length, "folder-b", "参考 B", "delta.example"));
    }
    for (let i = 0; i < 15; i += 1) {
      bookmarks.push(makeBookmark(bookmarks.length, null, null, "unfiled.example"));
    }

    const { container } = renderPage(createStore({
      listBookmarks: vi.fn().mockResolvedValue(bookmarks),
      listFolders: vi.fn().mockResolvedValue(folders),
    }));

    await screen.findByText("150 条资料");
    const header = container.querySelector<HTMLElement>(".bookmarks-header")!;
    const toolbar = container.querySelector<HTMLElement>(".bookmark-toolbar")!;
    const loadMore = () => container.querySelector<HTMLButtonElement>(".bookmark-load-more");
    expect(container.querySelectorAll(".bookmark-card")).toHaveLength(48);

    const sortSelect = within(toolbar).getByLabelText("书签排序");
    fireEvent.change(sortSelect, { target: { value: "domain-asc" } });
    const firstDomains = Array.from(container.querySelectorAll(".bookmark-domain")).slice(0, 21).map((el) => el.textContent);
    expect(firstDomains.slice(0, 20).every((domain) => domain === "alpha.example")).toBe(true);
    expect(firstDomains[20]).toBe("beta.example");

    fireEvent.change(sortSelect, { target: { value: "updated-desc" } });
    fireEvent.click(within(toolbar).getByRole("button", { name: "文件夹视图" }));
    const sidebar = container.querySelector<HTMLElement>(".bookmark-folder-sidebar")!;
    expect(within(sidebar).getByRole("button", { name: "查看全部书签" })).toHaveTextContent("150");
    expect(within(sidebar).getByRole("button", { name: "查看文件夹 研究 A" })).toHaveTextContent("110");
    expect(within(sidebar).getByRole("button", { name: "查看文件夹 参考 B" })).toHaveTextContent("25");

    fireEvent.click(within(sidebar).getByRole("button", { name: "展开文件夹 研究 A" }));
    expect(within(sidebar).getByRole("button", { name: "查看文件夹 子目录 A1" })).toHaveTextContent("50");

    fireEvent.click(within(sidebar).getByRole("button", { name: "查看文件夹 研究 A" }));
    const browser = container.querySelector<HTMLElement>(".bookmark-folder-browser")!;
    expect(within(browser).getByText("1 个文件夹 · 60 条链接")).toBeInTheDocument();
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(48);
    expect(loadMore()).toHaveTextContent("继续显示 还有 12 条");

    fireEvent.click(loadMore()!);
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(60);
    expect(loadMore()).toBeNull();

    const searchBox = within(toolbar).getByRole("searchbox", { name: "搜索书签" });
    fireEvent.change(searchBox, { target: { value: "唯一深层论文" } });
    expect(within(browser).getByText("1 个文件夹 · 1 条链接")).toBeInTheDocument();
    expect(within(browser).getByRole("button", { name: "打开书签 唯一深层论文" })).toBeInTheDocument();
    expect(within(browser).getByText("研究 A / 子目录 A1 / 孙目录 A2")).toBeInTheDocument();

    fireEvent.click(within(header).getByRole("button", { name: "清除筛选" }));
    expect(within(sidebar).getByRole("button", { name: "查看全部书签" })).toHaveTextContent("150");
    expect(within(sidebar).getByRole("button", { name: "查看文件夹 研究 A" })).toHaveTextContent("110");
    expect(within(browser).getByText("2 个文件夹 · 15 条链接")).toBeInTheDocument();
    expect(container.querySelectorAll(".bookmark-folder-link-row")).toHaveLength(15);
  });
});
