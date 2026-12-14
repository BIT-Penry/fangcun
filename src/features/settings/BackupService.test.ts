import { strToU8 } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { BackupService, RESTORE_RECEIPT } from "./BackupService";
import { createBackupArchive, readBackupArchive } from "./backupArchive";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.2.0" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({
  tempDir: async () => "/tmp", appDataDir: async () => "/local/fangcun", join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn().mockResolvedValue("/backups/资料.zip") }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 1 }, readFile: vi.fn(), writeFile: vi.fn(), remove: vi.fn(),
}));

describe("backup restore", () => {
  const db = { execute: vi.fn(), select: vi.fn(), close: vi.fn() };
  const service = new BackupService(db);
  const current = new Uint8Array(512);
  current.set(strToU8("SQLite format 3\0"));
  const incoming = current.slice();
  incoming[100] = 1;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readFile).mockImplementation(async (path) => path === "/backups/资料.zip"
      ? createBackupArchive(incoming, "0.1.0", "2026-08-22T00:00:00.000Z") : current);
  });

  it("checks the archive and exposes its identity without touching the current database", async () => {
    expect(await service.selectBackup()).toMatchObject({
      name: "资料.zip", manifest: { appVersion: "0.1.0", createdAt: "2026-08-22T00:00:00.000Z" },
    });
    expect(db.execute).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("never snapshots or restores after cancellation or a failed archive check", async () => {
    vi.mocked(open).mockResolvedValueOnce(null);
    expect(await service.selectBackup()).toBeNull();
    expect(readFile).not.toHaveBeenCalled();
    vi.mocked(readFile).mockResolvedValueOnce(strToU8("invalid"));
    await expect(service.selectBackup()).rejects.toThrow(/ZIP/);
    expect(writeFile).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("uses the reviewed bytes, then carries the exact safety path across reload", async () => {
    const selected = await service.selectBackup();
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload }, sessionStorage });
    try {
      const path = await service.restoreBackup(selected!);
      expect(invoke).toHaveBeenCalledWith("restore_database", incoming);
      expect(readFile).toHaveBeenCalledTimes(2);
      expect(path).toBe(`/local/fangcun/${vi.mocked(writeFile).mock.calls[0][0]}`);
      expect(sessionStorage.getItem(RESTORE_RECEIPT)).toBe(path);
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the current connection and its safety archive when native validation fails", async () => {
    vi.mocked(invoke).mockRejectedValueOnce("数据库版本不兼容");
    const selected = await service.selectBackup();
    await expect(service.restoreBackup(selected!)).rejects.toThrow("数据库版本不兼容");
    expect(sessionStorage.getItem(RESTORE_RECEIPT)).toBeNull();
    expect(invoke).toHaveBeenCalledWith("restore_database", incoming);
    expect(db.close).not.toHaveBeenCalled();
    expect(writeFile).toHaveBeenCalledOnce();
    const [name, bytes] = vi.mocked(writeFile).mock.calls[0];
    expect(name).toMatch(/^fangcun-before-restore-.*\.zip$/);
    expect(readBackupArchive(bytes as Uint8Array).database).toEqual(current);
  });

  it("aborts if the safety archive cannot be written", async () => {
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("磁盘空间不足"));
    const selected = await service.selectBackup();
    await expect(service.restoreBackup(selected!)).rejects.toThrow("磁盘空间不足");
    expect(invoke).not.toHaveBeenCalled();
    expect(db.close).not.toHaveBeenCalled();
  });
});
