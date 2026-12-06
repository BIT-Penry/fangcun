import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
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

function renderShell() {
  return render(
    <BrowserPreferenceProvider>
      <MemoryRouter initialEntries={["/"]}>
        <BookmarksProvider repository={bookmarks}>
          <PromptsProvider repository={prompts}>
            <SkillsProvider repository={skills}>
              <NewsProvider repository={news}>
                <StatusProvider repository={status}><AppShell /></StatusProvider>
              </NewsProvider>
            </SkillsProvider>
          </PromptsProvider>
        </BookmarksProvider>
      </MemoryRouter>
    </BrowserPreferenceProvider>,
  );
}

describe("AppShell", () => {
  it("renders the minimal navigation and changes pages", async () => {
    const user = userEvent.setup();
    renderShell();

    const navigation = screen.getByRole("navigation", { name: "主导航" });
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

  it("opens global search with Command K", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.keyboard("{Meta>}k{/Meta}");
    expect(screen.getByRole("dialog", { name: "全局搜索" })).toBeInTheDocument();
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

    const quickAddBookmark = await screen.findByRole("button", { name: "书签" });
    await user.keyboard("{Meta>}n{/Meta}");
    expect(quickAddBookmark).toHaveFocus();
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
                  <StatusProvider repository={status}><AppShell /></StatusProvider>
                </NewsProvider>
              </SkillsProvider>
            </PromptsProvider>
          </BookmarksProvider>
        </MemoryRouter>
      </BrowserPreferenceProvider>,
    );

    expect(await screen.findByRole("button", { name: "打开常用书签 arXiv Robotics" })).toBeInTheDocument();
  });
});
