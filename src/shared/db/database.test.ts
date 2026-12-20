import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { getLegacyBackupName, initializeDatabase, resetDatabaseForTests, writeRecord } from "./database";
import type { DatabasePort } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load: vi.fn() } }));

describe("database adapter", () => {
  beforeEach(() => resetDatabaseForTests());

  it("blocks migration when the legacy snapshot fails and exposes its name after retry", async () => {
    const name = "fangcun-before-migration-12-1.db";
    vi.mocked(invoke).mockRejectedValueOnce(new Error("备份失败")).mockResolvedValueOnce(name);
    vi.mocked(Database.load).mockResolvedValue({} as Database);
    await expect(initializeDatabase()).rejects.toThrow("备份失败");
    expect(Database.load).not.toHaveBeenCalled();
    await initializeDatabase();
    expect(invoke).toHaveBeenCalledWith("backup_legacy_database");
    expect(Database.load).toHaveBeenCalledOnce();
    expect(getLegacyBackupName()).toBe(name);
  });

  it("loads the application database once", async () => {
    const fakeDb = {} as DatabasePort;
    const loader = vi.fn().mockResolvedValue(fakeDb);
    await expect(initializeDatabase(loader)).resolves.toBe(fakeDb);
    await expect(initializeDatabase(loader)).resolves.toBe(fakeDb);
    expect(loader).toHaveBeenCalledOnce();
    expect(loader).toHaveBeenCalledWith("sqlite:fangcun.db");
  });

  it("uses the native record writer and never falls back to separate SQL statements", async () => {
    const base = { select: vi.fn(), execute: vi.fn() };
    const input = {
      timestamp: "2026-12-19T12:30:00.000Z", tags: [" 论文 ", "论文"],
      data: { kind: "prompt" as const, title: "标题", content: "内容", notes: "", isFavorite: false },
    };
    const ids = vi.fn().mockReturnValueOnce("record").mockReturnValueOnce("tag");
    await expect(writeRecord(base, ids, input)).rejects.toThrow("资料保存服务不可用");
    vi.mocked(Database.load).mockResolvedValueOnce(base as unknown as Database);
    const db = await initializeDatabase();
    await expect(writeRecord(db, ids, input)).resolves.toBe("record");
    expect(invoke).toHaveBeenLastCalledWith("write_record", { request: {
      id: "record", mode: "create", timestamp: input.timestamp, tags: [{ id: "tag", name: "论文" }], data: input.data,
    } });
    expect(base.execute).not.toHaveBeenCalled();
  });

  it("allows retry after an initialization failure", async () => {
    const fakeDb = {} as DatabasePort;
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error("open failed"))
      .mockResolvedValueOnce(fakeDb);
    await expect(initializeDatabase(loader)).rejects.toThrow("open failed");
    await expect(initializeDatabase(loader)).resolves.toBe(fakeDb);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("uses typed folder and import commands and preserves their errors", async () => {
    vi.mocked(Database.load).mockResolvedValueOnce({} as Database);
    const db = await initializeDatabase();
    const request = { timestamp: "2026-12-19T12:30:00.000Z", strategy: "skip" as const, bookmarks: [] };
    vi.mocked(invoke).mockRejectedValueOnce("要删除的文件夹不存在").mockRejectedValueOnce("资料库正忙");
    await expect(db.deleteBookmarkFolder!("研究")).rejects.toThrow("要删除的文件夹不存在");
    expect(invoke).toHaveBeenLastCalledWith("delete_bookmark_folder", { id: "研究" });
    await expect(db.importBookmarks!(request)).rejects.toThrow("资料库正忙");
    expect(invoke).toHaveBeenLastCalledWith("import_bookmarks", { request });
  });
});
