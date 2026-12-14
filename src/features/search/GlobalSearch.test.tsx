import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { BookmarksProvider } from "../bookmarks/BookmarksContext";
import type { BookmarksStore } from "../bookmarks/types";
import { PromptsProvider } from "../prompts/PromptsContext";
import type { PromptsStore } from "../prompts/types";
import { SkillsProvider } from "../skills/SkillsContext";
import type { SkillsStore } from "../skills/types";
import { GlobalSearch } from "./GlobalSearch";

vi.mock("../../shared/openExternal", () => ({ openExternalUrl: vi.fn().mockResolvedValue(undefined) }));

const bookmarks = {
  searchBookmarks: vi.fn().mockResolvedValue([{
    id: "bookmark-1", url: "https://pytorch.org", normalizedUrl: "https://pytorch.org/",
    title: "PyTorch", description: "", faviconUrl: null, folderId: null, folderName: null,
    tags: [], createdAt: "", updatedAt: "",
  }]),
} as unknown as BookmarksStore;
const prompts = {
  searchPrompts: vi.fn().mockResolvedValue([{
    id: "prompt-1", title: "代码审查", content: "Review PyTorch code", notes: "",
    isFavorite: false, tags: [], createdAt: "", updatedAt: "",
  }]),
} as unknown as PromptsStore;
const skills = {
  searchSkills: vi.fn().mockResolvedValue([{
    id: "skill-1", name: "PyTorch 论文精读", description: "读取论文与代码", content: "# Skill",
    notes: "", sourceName: "SKILL.md", packageType: "markdown", packageData: null,
    coverDataUrl: null, isFavorite: false, tags: [], compatibility: [], resources: [],
    createdAt: "", updatedAt: "",
  }]),
} as unknown as SkillsStore;

function CurrentRoute() {
  const location = useLocation();
  return <output aria-label="当前路径">{location.pathname}{location.search}{location.hash}</output>;
}

function renderSearch() {
  render(
    <MemoryRouter>
      <CurrentRoute />
      <BookmarksProvider repository={bookmarks}>
        <PromptsProvider repository={prompts}>
          <SkillsProvider repository={skills}>
            <BrowserPreferenceProvider initialPreference="firefox">
              <GlobalSearch open onClose={vi.fn()} />
            </BrowserPreferenceProvider>
          </SkillsProvider>
        </PromptsProvider>
      </BookmarksProvider>
    </MemoryRouter>,
  );
}

describe("GlobalSearch", () => {
  it.each([
    ["二维码", "二维码", "/tools/qr"],
    ["ocr", "文字识别", "/tools/ocr"],
    ["备份", "数据与恢复", "/settings#data"],
    ["KIMI", "智能服务", "/settings#ai"],
  ])("finds %s and navigates to its local page", async (query, title, path) => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox"), query);
    await screen.findByText(title);
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("当前路径")).toHaveTextContent(path);
  });

  it("opens a webpage only on an explicit request, using the preferred browser", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox"), "PyTorch");
    const edit = await screen.findByRole("button", { name: "编辑书签 PyTorch" });
    await user.keyboard("{Meta>}c{/Meta}");
    expect(await navigator.clipboard.readText()).toBe("https://pytorch.org");
    await user.click(edit);
    expect(openExternalUrl).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "打开网页 PyTorch" }));
    expect(openExternalUrl).toHaveBeenCalledWith("https://pytorch.org", "firefox");
  });

  it("searches local modules and groups the results", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox", { name: "搜索方寸" }), "PyTorch");
    await waitFor(() => expect(bookmarks.searchBookmarks).toHaveBeenCalledWith("PyTorch", 5));
    expect(await screen.findByText("Review PyTorch code")).toBeInTheDocument();
    expect(screen.getByText("读取论文与代码")).toBeInTheDocument();
    expect(screen.queryByText("日记")).not.toBeInTheDocument();
    await user.click(screen.getByText("PyTorch 论文精读"));
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/skills/skill-1");
  });

  it.each([
    ["{Enter}", "/bookmarks?edit=bookmark-1"],
    ["{ArrowDown}{Enter}", "/prompts?open=prompt-1"],
    ["{ArrowUp}{Enter}", "/skills/skill-1"],
  ])("opens the selected result with %s", async (keys, path) => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox"), "PyTorch");
    await screen.findByText("Review PyTorch code");
    await user.keyboard(keys);
    expect(screen.getByLabelText("当前路径")).toHaveTextContent(path);
  });

  it("copies the selected result and preserves the query for the full list", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox"), "PyTorch");
    await screen.findByText("Review PyTorch code");
    await user.keyboard("{ArrowDown}{Meta>}c{/Meta}");
    expect(await navigator.clipboard.readText()).toBe("Review PyTorch code");
    await user.click(screen.getByRole("button", { name: "查看全部提示词" }));
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/prompts?q=PyTorch");
  });

  it("leaves copying selected query text and IME confirmation to the input", async () => {
    const user = userEvent.setup();
    renderSearch();
    const field = screen.getByRole("searchbox") as HTMLInputElement;
    await user.type(field, "PyTorch");
    await screen.findByText("Review PyTorch code");
    field.setSelectionRange(0, 2);
    expect(field.dispatchEvent(new KeyboardEvent("keydown", { key: "c", metaKey: true, bubbles: true, cancelable: true }))).toBe(true);
    await user.copy();
    expect(await navigator.clipboard.readText()).toBe("Py");
    expect(field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }))).toBe(true);
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/");
  });

  it("clears stale results before the next request and after failure", async () => {
    const user = userEvent.setup();
    renderSearch();
    const field = screen.getByRole("searchbox");
    await user.type(field, "PyTorch");
    await screen.findByText("Review PyTorch code");
    vi.mocked(prompts.searchPrompts).mockRejectedValueOnce(new Error("read failed"));
    await user.type(field, "2");
    expect(screen.queryByText("Review PyTorch code")).not.toBeInTheDocument();
    await screen.findByRole("alert");
    expect(screen.queryByText("PyTorch 论文精读")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("PyTorch 论文精读")).toBeInTheDocument();
  });
});
