import { describe, expect, it, vi } from "vitest";
import type { DatabasePort } from "../../shared/db/types";
import { BookmarksRepository, DuplicateBookmarkError } from "./BookmarksRepository";

describe("BookmarksRepository", () => {
  it("loads bookmarks with folders and tags", async () => {
    const select = vi.fn()
      .mockResolvedValueOnce([{
        id: "bookmark-1",
        url: "https://example.com/docs",
        normalized_url: "https://example.com/docs",
        title: "Example Docs",
        description: "Reference",
        favicon_url: "https://example.com/icon.png",
        folder_id: "folder-1",
        folder_name: "文档",
        created_at: "2026-08-21T00:00:00.000Z",
        updated_at: "2026-08-21T00:00:00.000Z",
      }])
      .mockResolvedValueOnce([
        { bookmark_id: "bookmark-1", name: "API" },
        { bookmark_id: "bookmark-1", name: "参考" },
      ]);
    const db = { select, execute: vi.fn() } as unknown as DatabasePort;

    await expect(new BookmarksRepository(db).listBookmarks()).resolves.toEqual([expect.objectContaining({
      id: "bookmark-1",
      folderName: "文档",
      faviconUrl: "https://example.com/icon.png",
      tags: ["API", "参考"],
    })]);
  });

  it("creates a bookmark, folder, and case-insensitive unique tags", async () => {
    const writeRecord = vi.fn();
    const ids = ["folder-1", "bookmark-1", "tag-proposal"];
    const db = { select: vi.fn(), execute: vi.fn(), writeRecord };
    const repository = new BookmarksRepository(
      db,
      () => ids.shift() ?? "extra-id",
      () => "2026-08-21T00:00:00.000Z",
    );

    await repository.createBookmark({
      url: "HTTPS://Example.com:443#intro",
      title: "Example",
      description: " Reference ",
      faviconUrl: "https://example.com/icon.png",
      folderName: "文档",
      tags: ["API", "api", ""],
    });

    expect(writeRecord).toHaveBeenCalledExactlyOnceWith({
      id: "bookmark-1", mode: "create", timestamp: "2026-08-21T00:00:00.000Z",
      tags: [{ name: "api", id: "tag-proposal" }],
      data: {
        kind: "bookmark", url: "HTTPS://Example.com:443#intro", normalizedUrl: "https://example.com/",
        title: "Example", description: "Reference", faviconUrl: "https://example.com/icon.png",
        folders: [{ name: "文档", id: "folder-1" }],
      },
    });
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("creates nested folders from a manually entered path", async () => {
    const writeRecord = vi.fn();
    const ids = ["folder-research", "folder-papers", "bookmark-1"];
    const repository = new BookmarksRepository(
      { select: vi.fn(), execute: vi.fn(), writeRecord },
      () => ids.shift() ?? "extra-id",
      () => "2026-08-21T00:00:00.000Z",
    );

    await repository.createBookmark({
      url: "https://example.com/paper",
      title: "论文主页",
      description: "",
      faviconUrl: "",
      folderName: "研究 / 论文",
      tags: [],
    });

    expect(writeRecord).toHaveBeenCalledExactlyOnceWith({
      id: "bookmark-1", mode: "create", timestamp: "2026-08-21T00:00:00.000Z", tags: [],
      data: {
        kind: "bookmark", url: "https://example.com/paper", normalizedUrl: "https://example.com/paper",
        title: "论文主页", description: "", faviconUrl: null,
        folders: [{ name: "研究", id: "folder-research" }, { name: "论文", id: "folder-papers" }],
      },
    });
  });

  it("creates an empty child folder while rejecting duplicate sibling names", async () => {
    const select = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "folder-existing" }]);
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repository = new BookmarksRepository(
      { select, execute } as unknown as DatabasePort,
      () => "folder-new",
      () => "2026-08-26T00:00:00.000Z",
    );

    await expect(repository.createFolder(" 实验 ", "folder-research")).resolves.toBe("folder-new");
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO bookmark_folders"), [
      "folder-new", "folder-research", "实验", "2026-08-26T00:00:00.000Z",
    ]);
    await expect(repository.createFolder("实验", "folder-research"))
      .rejects.toThrow("当前位置已有同名文件夹");
  });

  it("renames a folder while rejecting duplicate sibling names", async () => {
    const select = vi.fn()
      .mockResolvedValueOnce([{ parent_id: "folder-research" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ parent_id: "folder-research" }])
      .mockResolvedValueOnce([{ id: "folder-existing" }]);
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repository = new BookmarksRepository(
      { select, execute } as unknown as DatabasePort,
      () => "unused",
      () => "2026-08-26T00:00:00.000Z",
    );

    await expect(repository.renameFolder("folder-linux", " Linux 入门 ")).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledWith(
      "UPDATE bookmark_folders SET name = $1, updated_at = $2 WHERE id = $3",
      ["Linux 入门", "2026-08-26T00:00:00.000Z", "folder-linux"],
    );
    await expect(repository.renameFolder("folder-linux", "Docker"))
      .rejects.toThrow("当前位置已有同名文件夹");
  });

  it("reports duplicate normalized URLs", async () => {
    const db = { select: vi.fn(), execute: vi.fn(), writeRecord: vi.fn().mockRejectedValueOnce("duplicate-bookmark") };
    const repository = new BookmarksRepository(db, () => "bookmark-1");

    await expect(repository.createBookmark({
      url: "https://example.com",
      title: "Example",
      description: "",
      faviconUrl: "",
      folderName: "",
      tags: [],
    })).rejects.toBeInstanceOf(DuplicateBookmarkError);
  });

  it("announces edits only after commit and retains the original identifier on retry", async () => {
    const writeRecord = vi.fn().mockRejectedValueOnce("资料库正忙");
    const repository = new BookmarksRepository({ select: vi.fn(), execute: vi.fn(), writeRecord });
    const input = { url: "https://EXAMPLE.com/", title: "", description: "", faviconUrl: "", folderName: "", tags: [] };
    const changed = vi.fn();
    window.addEventListener("fangcun:bookmarks-changed", changed);
    try {
      await expect(repository.updateBookmark("existing", input)).rejects.toThrow("资料库正忙");
      expect(changed).not.toHaveBeenCalled();
      await repository.updateBookmark("existing", input);
      expect(changed).toHaveBeenCalledOnce();
      expect(writeRecord).toHaveBeenLastCalledWith(expect.objectContaining({
        id: "existing", mode: "update", data: expect.objectContaining({ title: "example.com", folders: [] }),
      }));
    } finally {
      window.removeEventListener("fangcun:bookmarks-changed", changed);
    }
  });

  it("deletes an empty folder branch without announcing bookmark changes", async () => {
    const deleteBookmarkFolder = vi.fn().mockResolvedValue(0);
    const db = { select: vi.fn(), execute: vi.fn(), deleteBookmarkFolder };
    const changed = vi.fn();
    window.addEventListener("fangcun:bookmarks-changed", changed);
    try {
      await expect(new BookmarksRepository(db).deleteFolder("folder-research")).resolves.toBeUndefined();
      expect(deleteBookmarkFolder).toHaveBeenCalledExactlyOnceWith("folder-research");
      expect(changed).not.toHaveBeenCalled();
      expect(db.execute).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("fangcun:bookmarks-changed", changed);
    }
  });

  it("announces folder and bookmark removal only after the entire branch commits", async () => {
    const deleteBookmarkFolder = vi.fn().mockRejectedValueOnce(new Error("资料库正忙")).mockResolvedValueOnce(2);
    const db = { select: vi.fn(), execute: vi.fn(), deleteBookmarkFolder };
    const repository = new BookmarksRepository(db);
    const changed = vi.fn();
    window.addEventListener("fangcun:bookmarks-changed", changed);
    try {
      await expect(repository.deleteFolder("folder-research")).rejects.toThrow("资料库正忙");
      expect(changed).not.toHaveBeenCalled();
      await expect(repository.deleteFolder("folder-research")).resolves.toBeUndefined();
      expect(deleteBookmarkFolder.mock.calls).toEqual([["folder-research"], ["folder-research"]]);
      expect(changed).toHaveBeenCalledOnce();
      expect(db.select).not.toHaveBeenCalled();
      expect(db.execute).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("fangcun:bookmarks-changed", changed);
    }
  });

  it("moves a bookmark into another folder", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repository = new BookmarksRepository(
      { select: vi.fn(), execute } as unknown as DatabasePort,
      undefined,
      () => "2026-08-23T00:00:00.000Z",
    );

    await expect(repository.moveBookmark("bookmark-1", "folder-target")).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledWith(
      "UPDATE bookmarks SET folder_id = $1, updated_at = $2 WHERE id = $3",
      ["folder-target", "2026-08-23T00:00:00.000Z", "bookmark-1"],
    );
  });

  it("moves a folder to the root while preventing hierarchy cycles", async () => {
    const select = vi.fn().mockResolvedValue([{ id: "folder-child" }]);
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repository = new BookmarksRepository(
      { select, execute } as unknown as DatabasePort,
      undefined,
      () => "2026-08-23T00:00:00.000Z",
    );

    await expect(repository.moveFolder("folder-child", null)).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledWith(
      "UPDATE bookmark_folders SET parent_id = $1, updated_at = $2 WHERE id = $3",
      [null, "2026-08-23T00:00:00.000Z", "folder-child"],
    );

    await expect(repository.moveFolder("folder-parent", "folder-child")).rejects.toThrow("不能把文件夹移动到自己的子目录");
  });

  it("fills imported metadata without replacing an existing title or description", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repository = new BookmarksRepository(
      { select: vi.fn(), execute } as unknown as DatabasePort,
      undefined,
      () => "2026-08-23T00:00:00.000Z",
    );

    await repository.updateBookmarkMetadata(
      "bookmark-1",
      "AI 生成的简介",
      "https://example.com/favicon.ico",
    );

    expect(execute).toHaveBeenCalledWith(expect.stringContaining("CASE WHEN TRIM(description) = ''"), [
      "AI 生成的简介",
      "https://example.com/favicon.ico",
      "2026-08-23T00:00:00.000Z",
      "bookmark-1",
    ]);
    expect(execute.mock.calls[0][0]).not.toContain("title =");
  });

  it("imports bookmarks while preserving nested folders, with no partial writes on failure", async () => {
    const result = {
      importedCount: 1, updatedCount: 0, skippedCount: 0,
      enrichmentTargets: [{ id: "bookmark-1", url: "https://example.com/paper" }],
    };
    const importBookmarks = vi.fn().mockRejectedValueOnce(new Error("资料库正忙")).mockResolvedValueOnce(result);
    const db = { select: vi.fn(), execute: vi.fn(), importBookmarks };
    const ids = ["first-root", "first-child", "first-bookmark", "folder-research", "folder-papers", "bookmark-1"];
    const repository = new BookmarksRepository(db, () => ids.shift()!, () => "2026-08-21T00:00:00.000Z");
    const rows = [{
      url: "https://example.com/paper", normalizedUrl: "https://example.com/paper",
      title: "论文主页", folderPath: [" 研究 ", "", "论文"],
    }];
    const changed = vi.fn();
    window.addEventListener("fangcun:bookmarks-changed", changed);
    try {
      await expect(repository.importBookmarks(rows, "fill")).rejects.toThrow("资料库正忙");
      expect(changed).not.toHaveBeenCalled();
      await expect(repository.importBookmarks(rows, "fill")).resolves.toEqual(result);
      expect(changed).toHaveBeenCalledOnce();
      expect(importBookmarks).toHaveBeenLastCalledWith({
        strategy: "fill", timestamp: "2026-08-21T00:00:00.000Z", bookmarks: [{
          id: "bookmark-1", url: "https://example.com/paper", normalizedUrl: "https://example.com/paper",
          title: "论文主页", folders: [{ id: "folder-research", name: "研究" }, { id: "folder-papers", name: "论文" }],
        }],
      });
      expect(db.select).not.toHaveBeenCalled();
      expect(db.execute).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("fangcun:bookmarks-changed", changed);
    }
  });

  it("does not create folders separately for skipped duplicate imports", async () => {
    const result = { importedCount: 0, updatedCount: 0, skippedCount: 1, enrichmentTargets: [] };
    const importBookmarks = vi.fn().mockResolvedValue(result);
    const db = { select: vi.fn(), execute: vi.fn(), importBookmarks };
    const repository = new BookmarksRepository(db);
    await expect(repository.importBookmarks([{
      url: "https://example.com", normalizedUrl: "https://example.com/",
      title: "Imported", folderPath: ["不应创建"],
    }], "skip")).resolves.toEqual(result);
    expect(importBookmarks).toHaveBeenCalledWith(expect.objectContaining({ strategy: "skip" }));
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("does not fall back to unsafe separate writes without the native batch services", async () => {
    const db = { select: vi.fn(), execute: vi.fn() };
    const repository = new BookmarksRepository(db);
    await expect(repository.deleteFolder("root")).rejects.toThrow("文件夹删除服务不可用");
    await expect(repository.importBookmarks([], "skip")).rejects.toThrow("书签导入服务不可用");
    expect(db.select).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("submits all 1,200 rows in one import even across SQL parameter batches", async () => {
    const rows = Array.from({ length: 1200 }, (_, index) => ({
      url: "https://example.org/" + index, normalizedUrl: "https://example.org/" + index,
      title: "论文 " + index, folderPath: ["研究", "2026/12"],
    }));
    const result = { importedCount: 0, updatedCount: 0, skippedCount: rows.length, enrichmentTargets: [] };
    const importBookmarks = vi.fn().mockResolvedValue(result);
    const repository = new BookmarksRepository({ select: vi.fn(), execute: vi.fn(), importBookmarks });
    await expect(repository.importBookmarks(rows, "skip")).resolves.toEqual(result);
    expect(importBookmarks).toHaveBeenCalledOnce();
    const [{ bookmarks }] = importBookmarks.mock.calls[0];
    expect(bookmarks).toHaveLength(rows.length);
    expect(bookmarks[1199]).toMatchObject({
      title: "论文 1199", folders: [{ name: "研究" }, { name: "2026/12" }],
    });
  });

  it("previews duplicates already stored in the library", async () => {
    const select = vi.fn().mockResolvedValue([{ count: 2 }]);
    const repository = new BookmarksRepository({ select, execute: vi.fn() } as unknown as DatabasePort);
    await expect(repository.countExistingBookmarks([
      "https://example.com/a", "https://example.com/b", "https://example.com/c",
    ])).resolves.toBe(2);
    expect(select).toHaveBeenCalledWith(expect.stringContaining("normalized_url IN ($1, $2, $3)"), [
      "https://example.com/a", "https://example.com/b", "https://example.com/c",
    ]);
  });

  it("pins and unpins a bookmark without changing updated_at", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repository = new BookmarksRepository(
      { select: vi.fn(), execute } as unknown as DatabasePort,
      () => "id-1",
      () => "2026-12-05T15:00:00.000Z",
    );

    await repository.setBookmarkPinned("bookmark-1", true);
    expect(execute).toHaveBeenCalledWith(
      "UPDATE bookmarks SET pinned_at = $1 WHERE id = $2",
      ["2026-12-05T15:00:00.000Z", "bookmark-1"],
    );

    await repository.setBookmarkPinned("bookmark-1", false);
    expect(execute).toHaveBeenLastCalledWith(
      "UPDATE bookmarks SET pinned_at = $1 WHERE id = $2",
      [null, "bookmark-1"],
    );
  });
});
