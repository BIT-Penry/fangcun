import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { BookmarksProvider } from "../bookmarks/BookmarksContext";
import type { Bookmark, BookmarksStore } from "../bookmarks/types";
import { PromptsProvider } from "../prompts/PromptsContext";
import type { PromptsStore } from "../prompts/types";
import { SkillsProvider } from "../skills/SkillsContext";
import type { SkillsStore } from "../skills/types";
import { PIN_KEY } from "../tools/pins";
import { GlobalSearch } from "./GlobalSearch";

vi.mock("../../shared/openExternal", () => ({ openExternalUrl: vi.fn().mockResolvedValue(undefined) }));

const bookmark: Bookmark = {
  id: "bookmark-1", url: "https://pytorch.org", normalizedUrl: "https://pytorch.org/",
  title: "PyTorch", description: "", faviconUrl: null, folderId: null, folderName: null,
  tags: [], createdAt: "", updatedAt: "",
};
const bookmarks = {
  searchBookmarks: vi.fn().mockResolvedValue([bookmark]),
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
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows only valid pins, in pin order, without reading documents or storing queries", async () => {
    const user = userEvent.setup();
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key === PIN_KEY ? JSON.stringify(["qr", "obsolete", "ocr", "qr"]) : null,
      setItem,
    });
    renderSearch();
    expect(screen.getByText("已置顶工具")).toBeVisible();
    const pins = screen.getAllByRole("button", { name: /^打开工具/ });
    expect(pins.map((row) => row.getAttribute("aria-label"))).toEqual(["打开工具 二维码", "打开工具 文字识别"]);
    const field = screen.getByRole("searchbox");
    fireEvent.change(field, { target: { value: "备份" } });
    expect(screen.getByText("数据与恢复")).toBeVisible();
    expect(screen.queryByText("已置顶工具")).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "" } });
    await user.click(field);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/tools/ocr");
    expect(bookmarks.searchBookmarks).not.toHaveBeenCalled();
    expect(prompts.searchPrompts).not.toHaveBeenCalled();
    expect(skills.searchSkills).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("keeps empty search quiet and shows destinations before any repository is queried", () => {
    vi.stubGlobal("localStorage", { getItem: () => "broken" });
    renderSearch();
    expect(screen.queryByText("已置顶工具")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^打开工具/ })).not.toBeInTheDocument();
    const field = screen.getByRole("searchbox");
    fireEvent.change(field, { target: { value: "二维码" } });
    expect(screen.getByText("二维码")).toBeVisible();
    fireEvent.change(field, { target: { value: "备份" } });
    expect(screen.getByText("数据与恢复")).toBeVisible();
    expect(screen.queryByText("二维码")).not.toBeInTheDocument();
    expect(bookmarks.searchBookmarks).not.toHaveBeenCalled();
  });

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

  it.each(["Meta", "Control"])("opens the selected bookmark with %s+Enter and keeps ordinary Enter for editing", async (modifier) => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox"), "PyTorch");
    await screen.findByRole("button", { name: "编辑书签 PyTorch" });
    await user.keyboard(`{${modifier}>}{Enter}{/${modifier}}`);
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://pytorch.org", "firefox");
    expect(screen.getByLabelText("当前路径")).toHaveTextContent(/^\/$/);
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/bookmarks?edit=bookmark-1");
    expect(openExternalUrl).toHaveBeenCalledTimes(1);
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
    expect(fireEvent.keyDown(field, { key: "Enter", keyCode: 229, metaKey: true })).toBe(true);
    expect(openExternalUrl).not.toHaveBeenCalled();
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/");
  });

  it("reports browser errors but discards late failures after changing the search", async () => {
    const user = userEvent.setup();
    let fail!: (reason: Error) => void;
    vi.mocked(openExternalUrl)
      .mockRejectedValueOnce(new Error("browser unavailable"))
      .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    renderSearch();
    const field = screen.getByRole("searchbox");
    await user.type(field, "PyTorch");
    await screen.findByRole("button", { name: "编辑书签 PyTorch" });
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await screen.findByText("无法打开网页，请复制链接重试")).toBeVisible();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    fireEvent.change(field, { target: { value: "二维码" } });
    await act(async () => { fail(new Error("too late")); });
    expect(screen.queryByText("无法打开网页，请复制链接重试")).not.toBeInTheDocument();
    expect(screen.getByText("二维码")).toBeVisible();
  });

  it("clears stale results before the next request and after failure", async () => {
    const user = userEvent.setup();
    renderSearch();
    const field = screen.getByRole("searchbox");
    await user.type(field, "PyTorch");
    await screen.findByText("Review PyTorch code");
    vi.mocked(prompts.searchPrompts).mockRejectedValueOnce(new Error("read failed"));
    vi.mocked(skills.searchSkills).mockRejectedValueOnce(new Error("read failed"));
    await user.type(field, "2");
    expect(screen.queryByText("Review PyTorch code")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("提示词、技能库搜索失败");
    expect(screen.queryByText("PyTorch 论文精读")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "编辑书签 PyTorch" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("PyTorch 论文精读")).toBeInTheDocument();
    expect(screen.getByText("Review PyTorch code")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(bookmarks.searchBookmarks).toHaveBeenCalledTimes(2);
    expect(prompts.searchPrompts).toHaveBeenCalledTimes(3);
    expect(skills.searchSkills).toHaveBeenCalledTimes(3);
  });

  it("retries only a failed source while another is pending and keeps keyboard selection as rows arrive", async () => {
    const user = userEvent.setup();
    let finish!: (rows: Bookmark[]) => void;
    vi.mocked(bookmarks.searchBookmarks).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    vi.mocked(prompts.searchPrompts).mockRejectedValueOnce(new Error("read failed"));
    renderSearch();
    const field = screen.getByRole("searchbox");
    await user.type(field, "PyTorch");
    expect(await screen.findByRole("alert")).toHaveTextContent("提示词搜索失败");
    expect(screen.getByText("PyTorch 论文精读")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("Review PyTorch code")).toBeVisible();
    expect(field).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    await act(async () => { finish([bookmark]); });
    expect(screen.getByRole("button", { name: "编辑书签 PyTorch" })).toBeVisible();
    expect(bookmarks.searchBookmarks).toHaveBeenCalledTimes(1);
    expect(prompts.searchPrompts).toHaveBeenCalledTimes(2);
    expect(skills.searchSkills).toHaveBeenCalledTimes(1);
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/prompts?open=prompt-1");
  });

  it("keeps destinations usable even when all three local searches fail", async () => {
    const user = userEvent.setup();
    vi.mocked(bookmarks.searchBookmarks).mockRejectedValueOnce(new Error("read failed"));
    vi.mocked(prompts.searchPrompts).mockRejectedValueOnce(new Error("read failed"));
    vi.mocked(skills.searchSkills).mockRejectedValueOnce(new Error("read failed"));
    renderSearch();
    await user.type(screen.getByRole("searchbox"), "二维码");
    expect(await screen.findByRole("alert")).toHaveTextContent("书签、提示词、技能库搜索失败");
    expect(screen.queryByText("没有找到相关内容")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/tools/qr");
  });

  it("ignores both failed and successful responses from the previous query", async () => {
    let finish!: (rows: Bookmark[]) => void;
    let fail!: (reason: Error) => void;
    vi.mocked(bookmarks.searchBookmarks).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    vi.mocked(prompts.searchPrompts).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    renderSearch();
    const field = screen.getByRole("searchbox");
    fireEvent.change(field, { target: { value: "之前" } });
    await screen.findByText("PyTorch 论文精读");
    fireEvent.change(field, { target: { value: "现在" } });
    await screen.findByText("Review PyTorch code");
    await act(async () => { finish([{ ...bookmark, title: "之前" }]); fail(new Error("too late")); });
    expect(screen.queryByText("之前")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Review PyTorch code")).toBeVisible();
    expect(screen.getByRole("button", { name: "编辑书签 PyTorch" })).toBeVisible();
  });
});

it("以论文追踪为优先入口，快速回车不会打开只在描述中提及论文的工具", async () => {
  const user = userEvent.setup();
  renderSearch();
  const input = screen.getByRole("searchbox", { name: "搜索方寸" });
  await user.type(input, "论文{Enter}");
  expect(screen.getByLabelText("当前路径")).toHaveTextContent("/#papers");
});
