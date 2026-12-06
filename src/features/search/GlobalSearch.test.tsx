import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { BookmarksProvider } from "../bookmarks/BookmarksContext";
import type { BookmarksStore } from "../bookmarks/types";
import { PromptsProvider } from "../prompts/PromptsContext";
import type { PromptsStore } from "../prompts/types";
import { SkillsProvider } from "../skills/SkillsContext";
import type { SkillsStore } from "../skills/types";
import { GlobalSearch } from "./GlobalSearch";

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
  return <output aria-label="当前路径">{location.pathname}{location.search}</output>;
}

describe("GlobalSearch", () => {
  it("searches local modules and groups the results", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CurrentRoute />
        <BookmarksProvider repository={bookmarks}>
          <PromptsProvider repository={prompts}>
            <SkillsProvider repository={skills}>
              <GlobalSearch open onClose={vi.fn()} />
            </SkillsProvider>
          </PromptsProvider>
        </BookmarksProvider>
      </MemoryRouter>,
    );
    await user.type(screen.getByRole("searchbox", { name: "搜索方寸" }), "PyTorch");
    await waitFor(() => expect(bookmarks.searchBookmarks).toHaveBeenCalledWith("PyTorch", 5));
    expect(await screen.findByText("Review PyTorch code")).toBeInTheDocument();
    expect(screen.getByText("读取论文与代码")).toBeInTheDocument();
    expect(screen.queryByText("日记")).not.toBeInTheDocument();
    await user.click(screen.getByText("PyTorch 论文精读"));
    expect(screen.getByLabelText("当前路径")).toHaveTextContent("/skills/skill-1");
  });
});
