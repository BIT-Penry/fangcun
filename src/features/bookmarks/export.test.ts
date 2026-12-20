import { describe, expect, it } from "vitest";
import { buildBookmarkHtml } from "./export";
import { parseBookmarkHtml } from "./import";
import type { Bookmark, BookmarkFolder } from "./types";

function makeBookmark(id: string, title: string, folderId: string | null): Bookmark {
  const url = `https://example.com/${id}`;
  return {
    id, url, normalizedUrl: url, title, folderId, folderName: null,
    description: "", faviconUrl: null, tags: [], createdAt: "", updatedAt: "",
  };
}

describe("buildBookmarkHtml", () => {
  it("exports browser-compatible HTML while preserving nested folders", () => {
    const folders: BookmarkFolder[] = [
      { id: "research", name: "研究 & 资料", parentId: null },
      { id: "papers", name: "论文", parentId: "research" },
    ];
    const bookmarks: Bookmark[] = [{
      id: "bookmark-1",
      url: "https://example.com/search?q=a&lang=zh",
      normalizedUrl: "https://example.com/search?q=a&lang=zh",
      title: "示例 <文档>",
      description: "",
      faviconUrl: null,
      folderId: "papers",
      folderName: "论文",
      tags: [],
      createdAt: "2026-08-24T00:00:00.000Z",
      updatedAt: "2026-08-24T01:00:00.000Z",
    }];

    const html = buildBookmarkHtml(bookmarks, folders);
    expect(html).toContain("<!DOCTYPE NETSCAPE-Bookmark-file-1>");
    expect(html).toContain("研究 &amp; 资料");
    expect(html).toContain("示例 &lt;文档&gt;");
    expect(html).toContain("q=a&amp;lang=zh");
    expect(parseBookmarkHtml(html).bookmarks).toEqual([
      expect.objectContaining({
        title: "示例 <文档>",
        url: "https://example.com/search?q=a&lang=zh",
        folderPath: ["研究 & 资料", "论文"],
      }),
    ]);
  });

  it("keeps unfiled bookmarks at the export root", () => {
    const html = buildBookmarkHtml([{
      id: "bookmark-root",
      url: "https://example.com",
      normalizedUrl: "https://example.com/",
      title: "根目录书签",
      description: "",
      faviconUrl: null,
      folderId: null,
      folderName: null,
      tags: [],
      createdAt: "",
      updatedAt: "",
    }], []);

    const preview = parseBookmarkHtml(html);
    expect(preview.duplicateInFileCount).toBe(0);
    expect(html.match(/<DT><A HREF=/g)).toHaveLength(1);
    expect(preview.bookmarks[0]).toEqual(expect.objectContaining({
      title: "根目录书签",
      folderPath: [],
    }));
  });

  it("writes every URL once before import deduplication and keeps numeric order at each level", () => {
    const folders: BookmarkFolder[] = [
      { id: "ten", name: "资料 10", parentId: null },
      { id: "two", name: "资料 2", parentId: null },
      { id: "child", name: "子目录", parentId: "two" },
    ];
    const bookmarks = [
      makeBookmark("root10", "书签 10", null),
      makeBookmark("in10", "书签 1", "ten"),
      makeBookmark("deep", "书签 1", "child"),
      makeBookmark("nested10", "书签 10", "two"),
      makeBookmark("nested2", "书签 2", "two"),
      makeBookmark("root2", "书签 2", null),
    ];
    const expected = ["root2", "root10", "nested2", "nested10", "deep", "in10"];
    const html = buildBookmarkHtml(bookmarks, folders);
    const anchors = Array.from(html.matchAll(/<DT><A HREF="https:\/\/example\.com\/([^"]+)"/g), match => match[1]);
    expect(anchors).toEqual(expected);
    const preview = parseBookmarkHtml(html);
    expect(preview.duplicateInFileCount).toBe(0);
    expect(preview.invalidCount).toBe(0);
    expect(preview.bookmarks.map(bookmark => bookmark.url)).toEqual(expected.map(id => `https://example.com/${id}`));
    expect(preview.folderPaths).toEqual([["资料 2"], ["资料 2", "子目录"], ["资料 10"]]);
  });

  it("recovers missing parents, orphaned bookmarks, cycles and self-links exactly once", () => {
    const folders: BookmarkFolder[] = [
      { id: "b", name: "B", parentId: "a" },
      { id: "a", name: "A", parentId: "b" },
      { id: "c", name: "C", parentId: "b" },
      { id: "self", name: "Self", parentId: "self" },
      { id: "orphan", name: "Orphan", parentId: "missing" },
      { id: "leaf", name: "Leaf", parentId: "orphan" },
    ];
    const bookmarks = [
      makeBookmark("root", "One", null),
      makeBookmark("detached", "Two", "missing"),
      ...folders.map(folder => makeBookmark(folder.id, folder.name, folder.id)),
    ];
    const html = buildBookmarkHtml(bookmarks, folders);
    expect(html.match(/<DT><A HREF=/g)).toHaveLength(bookmarks.length);
    expect(html.match(/<DT><H3>/g)).toHaveLength(folders.length);
    const preview = parseBookmarkHtml(html);
    expect(preview.duplicateInFileCount).toBe(0);
    expect(preview.invalidCount).toBe(0);
    expect(preview.bookmarks.map(({ title, folderPath }) => [...folderPath, title])).toEqual([
      ["One"], ["Two"], ["Orphan", "Orphan"], ["Orphan", "Leaf", "Leaf"],
      ["A", "A"], ["A", "B", "B"], ["A", "B", "C", "C"], ["Self", "Self"],
    ]);
  });
});
