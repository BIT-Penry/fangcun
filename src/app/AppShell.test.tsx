import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookmarksProvider } from "../features/bookmarks/BookmarksContext";
import type { BookmarksStore } from "../features/bookmarks/types";
import { NewsProvider } from "../features/news/NewsContext";
import type { NewsStore } from "../features/news/types";
import { PromptsProvider } from "../features/prompts/PromptsContext";
import type { PromptsStore } from "../features/prompts/types";
import { StatusProvider } from "../features/status/StatusContext";
import type { StatusStore } from "../features/status/types";
import { AppShell } from "./AppShell";
import { BrowserPreferenceProvider } from "./browser/BrowserPreferenceProvider";
import { SkillsProvider } from "../features/skills/SkillsContext";
import type { SkillsStore } from "../features/skills/types";

vi.mock("../features/news/newsService", () => ({
  fetchNewsFeeds: vi.fn().mockResolvedValue([]),
  summarizeNewsItems: vi.fn().mockResolvedValue([]),
}));

const bookmarks: BookmarksStore = {
  listBookmarks: async () => [],
  listFolders: async () => [],
  createBookmark: async () => undefined,
  createFolder: async () => "folder-new",
  renameFolder: async () => undefined,
  updateBookmark: async () => undefined,
  updateBookmarkMetadata: async () => undefined,
  deleteBookmark: async () => undefined,
  deleteFolder: async () => undefined,
  moveBookmark: async () => undefined,
  moveFolder: async () => undefined,
  importBookmarks: async () => ({ importedCount: 0, updatedCount: 0, skippedCount: 0, enrichmentTargets: [] }),
  searchBookmarks: async () => [],
  countExistingBookmarks: async () => 0,
};

const prompts: PromptsStore = {
  listPrompts: async () => [],
  createPrompt: async () => "prompt-1",
  updatePrompt: async () => undefined,
  deletePrompt: async () => undefined,
  searchPrompts: async () => [],
};

const skills: SkillsStore = {
  updateSkillsFromSource: async () => {},
  listSkills: async () => [],
  getSkill: async () => null,
  createSkill: async () => "skill-1",
  updateSkill: async () => undefined,
  deleteSkill: async () => undefined,
  searchSkills: async () => [],
};

const news: NewsStore = {
  listNews: async () => [],
  replaceNews: async () => undefined,
  pruneNews: async () => undefined,
};

const status: StatusStore = {
  getStatus: async () => null,
  saveStatus: async () => undefined,
};

const home = {
  recent: async () => [], pinned: async () => [], savedUrls: async () => [],
  counts: async () => ({ unfiled: 0, untagged: 0 }),
};

function renderShell() {
  return render(
    <BrowserPreferenceProvider>
      <MemoryRouter initialEntries={["/"]}>
        <BookmarksProvider repository={bookmarks}>
          <PromptsProvider repository={prompts}>
            <SkillsProvider repository={skills}>
              <NewsProvider repository={news}>
                <StatusProvider repository={status}><AppShell homeRepository={home} /></StatusProvider>
              </NewsProvider>
            </SkillsProvider>
          </PromptsProvider>
        </BookmarksProvider>
      </MemoryRouter>
    </BrowserPreferenceProvider>,
  );
}

describe("AppShell", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", window.sessionStorage);
    localStorage.setItem("fangcun.guide.startup", "once");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("首页的普通链接和快捷操作也必须保护折叠的论文草稿", async () => {
    const user = userEvent.setup();
    const ask = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", ask);
    renderShell();
    await user.click(await screen.findByRole("button", { name: "论文追踪" }));
    await user.type(await screen.findByLabelText("订阅名称"), "未保存");
    await user.click(screen.getByRole("button", { name: "每日简报" }));
    await user.click(screen.getByRole("link", { name: "添加书签" }));
    expect(ask).toHaveBeenCalledTimes(1);
    await user.keyboard("{Control>}n{/Control}");
    await user.click(screen.getByRole("button", { name: "提示词" }));
    expect(ask).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "论文追踪" }));
    expect(screen.getByLabelText("订阅名称")).toHaveValue("未保存");
    ask.mockReturnValue(true);
    await user.click(screen.getByRole("link", { name: "添加书签" }));
    expect(await screen.findByRole("heading", { name: "书签" })).toBeVisible();
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("renders the minimal navigation and changes pages", async () => {
    const user = userEvent.setup();
    renderShell();

    const navigation = screen.getByRole("navigation", { name: "主导航" });
    expect(screen.queryByRole("dialog", { name: "方寸新手引导" })).toBeNull();
    expect(within(navigation).getByRole("link", { name: "首页" })).toHaveAttribute("aria-current", "page");
    expect(within(navigation).getByRole("link", { name: "书签" })).toBeInTheDocument();
    expect(within(navigation).getByRole("link", { name: "提示词" })).toBeInTheDocument();
    expect(within(navigation).getByRole("link", { name: "技能库" })).toBeInTheDocument();
    expect(within(navigation).getByRole("link", { name: "工具箱" })).toBeInTheDocument();
    expect(within(navigation).queryByRole("link", { name: "日记" })).not.toBeInTheDocument();
    expect(within(navigation).getByRole("link", { name: "设置" })).toBeInTheDocument();

    await user.click(within(navigation).getByRole("link", { name: "书签" }));
    expect(screen.getByRole("heading", { name: "书签" })).toBeInTheDocument();
  });

  it("shows the Windows shortcuts and opens search with Ctrl+K", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    try {
      const user = userEvent.setup();
      renderShell();
      const nav = within(screen.getByRole("navigation", { name: "主导航" }));
      expect(nav.getByRole("button", { name: "搜索" })).toHaveTextContent("Ctrl+K");
      expect(nav.getByRole("button", { name: "快速添加" })).toHaveTextContent("Ctrl+N");
      await user.keyboard("{Control>}k{/Control}");
      expect(screen.getByRole("dialog", { name: "全局搜索" })).toBeVisible();
    } finally {
      platform.mockRestore();
    }
  });

  it("opens global search with Command K", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.keyboard("{Meta>}k{/Meta}");
    expect(screen.getByRole("dialog", { name: "全局搜索" })).toBeInTheDocument();
  });

  it("keeps a bookmark draft focused when a background import finishes", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByRole("link", { name: "书签" }));
    await user.keyboard("{Meta>}n{/Meta}");
    const field = await screen.findByPlaceholderText("留空时使用网站域名");
    await user.type(field, "排版参考");
    fireEvent(window, new CustomEvent("fangcun:skill-import", {
      detail: { message: "已导入 1 个技能", path: "/skills/skill-1" },
    }));
    expect(field).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "查看" }));
    expect(field).toHaveValue("排版参考");
    expect(screen.getByText("请先保存或关闭正在编辑的内容")).toBeVisible();
  });

  it("lets people collapse and expand the sidebar", async () => {
    const user = userEvent.setup();
    const { container } = renderShell();

    await user.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(container.querySelector(".app-shell")).toHaveClass("sidebar-collapsed");
    await user.click(screen.getByRole("button", { name: "展开侧栏" }));
    expect(container.querySelector(".app-shell")).not.toHaveClass("sidebar-collapsed");
  });

  it("focuses the current module quick add with Command N", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.keyboard("{Meta>}n{/Meta}");
    const quickAddBookmark = await screen.findByRole("button", { name: "书签" });
    expect(quickAddBookmark).toHaveFocus();
  });

  it("keeps quick add in the sidebar when switching to tools and back", async () => {
    const user = userEvent.setup();
    renderShell();
    const nav = within(screen.getByRole("navigation", { name: "主导航" }));
    const quickAdd = () => nav.getByRole("button", { name: "快速添加" });

    expect(quickAdd()).toBeEnabled();
    await user.click(nav.getByRole("link", { name: "工具箱" }));
    expect(quickAdd()).toBeDisabled();
    await user.click(screen.getByText("跳过"));
    await user.click(nav.getByRole("link", { name: "首页" }));
    await user.click(quickAdd());
    expect(await screen.findByRole("button", { name: "书签" })).toHaveFocus();
  });

  it("displays pinned bookmarks in the sidebar quick area", async () => {
    const pinnedStore: BookmarksStore = {
      ...bookmarks,
      listBookmarks: async () => [{
        id: "pin-1",
        url: "https://arxiv.org/list/cs.RO/recent",
        normalizedUrl: "https://arxiv.org/list/cs.RO/recent",
        title: "arXiv Robotics",
        description: "",
        faviconUrl: null,
        folderId: null,
        folderName: null,
        tags: [],
        pinnedAt: "2026-12-05T15:00:00.000Z",
        createdAt: "2026-12-05T10:00:00.000Z",
        updatedAt: "2026-12-05T10:00:00.000Z",
      }],
    };
    render(
      <BrowserPreferenceProvider>
        <MemoryRouter initialEntries={["/"]}>
          <BookmarksProvider repository={pinnedStore}>
            <PromptsProvider repository={prompts}>
              <SkillsProvider repository={skills}>
                <NewsProvider repository={news}>
                  <StatusProvider repository={status}><AppShell homeRepository={{ ...home, pinned: pinnedStore.listBookmarks }} /></StatusProvider>
                </NewsProvider>
              </SkillsProvider>
            </PromptsProvider>
          </BookmarksProvider>
        </MemoryRouter>
      </BrowserPreferenceProvider>,
    );

    expect(await screen.findByRole("button", { name: "打开常用书签 arXiv Robotics" })).toBeInTheDocument();
  });

  it("keeps an unsaved prompt intact on repeated new and leaves the editor open on search Escape", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByRole("link", { name: "提示词" }));
    await user.click(screen.getByText("跳过"));
    await user.keyboard("{Meta>}n{/Meta}{Meta>}k{/Meta}");
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toHaveClass("global-search");
    expect(screen.getByLabelText("提示词正文")).not.toBeVisible();
    await user.keyboard("{Escape}");
    const editor = screen.getByRole("dialog");
    const field = within(editor).getByLabelText("提示词正文");
    await user.type(field, "当前内容");
    await user.keyboard("{Meta>}n{/Meta}");
    expect(field).toHaveValue("当前内容");
  });

  it("does not interrupt quick creation or consume the first prompt tour", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.keyboard("{Meta>}n{/Meta}");
    await user.click(await screen.findByRole("button", { name: "提示词" }));
    expect(await screen.findByLabelText("提示词正文")).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "方寸新手引导" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("link", { name: "首页" }));
    await user.click(screen.getByRole("link", { name: "提示词" }));
    expect(await screen.findByText("存下常用的提示词")).toBeVisible();
  });

  it("anchors feature tours on the current page and waits for the palette tab", async () => {
    const user = userEvent.setup();
    renderShell();
    const tour = async (titles: string[]) => {
      for (const title of titles) {
        const dialog = await screen.findByRole("dialog", { name: "方寸新手引导" });
        expect(dialog).toHaveAttribute("data-side");
        expect(within(dialog).getByRole("switch", { name: "下次仍显示" })).not.toBeChecked();
        expect(within(dialog).getByRole("heading", { name: title })).toBeVisible();
        await user.click(within(dialog).getByText(title === titles[titles.length - 1] ? "完成" : "下一步"));
      }
      expect(screen.queryByRole("dialog")).toBeNull();
    };
    await user.click(screen.getByRole("link", { name: "提示词" }));
    await tour(["存下常用的提示词", "搜到就能复制"]);
    await user.click(screen.getByRole("link", { name: "技能库" }));
    await tour(["把技能收进来", "按用途找技能"]);
    await user.click(screen.getByRole("link", { name: "工具箱" }));
    await tour(["按分类逛工具箱", "按 / 快速查找"]);
    await user.click(screen.getByRole("link", { name: "打开翻译" }));
    await tour(["图片里的字也能翻译", "在其他应用里划词"]);
    await user.click(screen.getByRole("link", { name: "返回工具箱" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("link", { name: "打开颜色工具" }));
    await screen.findByRole("button", { name: "智能配色" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "智能配色" }));
    await tour(["说说想要的配色", "换张图看效果", "留一份给下次用"]);
    await user.click(screen.getByRole("button", { name: "取色与转换" }));
    await user.click(screen.getByRole("button", { name: "智能配色" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("exposes labels and actually expands at a narrow width", async () => {
    const user = userEvent.setup();
    const mq = window.matchMedia("(max-width: 1100px)");
    vi.mocked(window.matchMedia).mockReturnValueOnce({ ...mq, matches: true });
    const { container } = renderShell();
    expect(screen.getByRole("link", { name: "书签" })).toHaveAttribute("aria-label","书签");
    expect(container.querySelector(".app-shell")).toHaveClass("sidebar-collapsed");
    await user.click(screen.getByRole("button", { name: "展开侧栏" }));
    expect(container.querySelector(".app-shell")).not.toHaveClass("sidebar-collapsed");
    await user.click(screen.getByRole("link", { name: "书签" }));
    expect(container.querySelector(".app-shell")).toHaveClass("sidebar-collapsed");
  });
});
