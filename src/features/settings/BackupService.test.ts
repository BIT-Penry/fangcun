import { strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { confirm, message, open, save } from "@tauri-apps/plugin-dialog";
import { BaseDirectory, readFile, remove, stat, writeFile } from "@tauri-apps/plugin-fs";
import { BackupService, RESTORE_RECEIPT } from "./BackupService";
import { createBackupArchive, readBackupArchive } from "./backupArchive";
import * as archives from "./backupArchive";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.2.0" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({
  tempDir: async () => "/tmp", appDataDir: async () => "/local/fangcun", join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: vi.fn(), message: vi.fn(), open: vi.fn().mockResolvedValue("/backups/资料.zip"), save: vi.fn().mockResolvedValue("/backups/另存.zip"),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 1 }, readFile: vi.fn(), writeFile: vi.fn(), remove: vi.fn(),
  stat: vi.fn(),
}));

const fileInfo = (size: number) => ({ isFile: true, size } as Awaited<ReturnType<typeof stat>>);

describe("backup restore", () => {
  const db = { execute: vi.fn(), select: vi.fn(), close: vi.fn() };
  const service = new BackupService(db);
  const current = new Uint8Array(512);
  current.set(strToU8("SQLite format 3\0"));
  const incoming = current.slice();
  incoming[100] = 1;
  const incomingZip = createBackupArchive(incoming, "0.1.0", "2026-08-22T00:00:00.000Z");
  const written = new Map<string, Uint8Array>();

  beforeEach(() => {
    vi.clearAllMocks();
    written.clear();
    vi.mocked(stat).mockResolvedValue(fileInfo(incomingZip.length));
    vi.mocked(writeFile).mockImplementation(async (path, bytes) => {
      written.set(String(path), (bytes as Uint8Array).slice());
    });
    vi.mocked(readFile).mockImplementation(async (path) => path === "/backups/资料.zip"
      ? incomingZip : written.get(String(path)) ?? current);
  });

  afterEach(() => vi.restoreAllMocks());

  it("reads an exported backup back from the selected destination and preserves explicit overwrite behavior", async () => {
    vi.mocked(save).mockResolvedValueOnce(null);
    expect(await service.createBackup()).toBeNull();
    expect(db.execute).not.toHaveBeenCalled();
    expect(await service.createBackup()).toBe("/backups/另存.zip");
    expect(writeFile).toHaveBeenCalledWith("/backups/另存.zip", expect.any(Uint8Array));
    expect(readFile).toHaveBeenLastCalledWith("/backups/另存.zip", undefined);
    expect(readBackupArchive(written.get("/backups/另存.zip")!).database).toEqual(current);
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(/^\/tmp\/fangcun-snapshot-.*\.db$/));
  });

  it("does not report success when the exported archive cannot be read back", async () => {
    vi.mocked(readFile).mockResolvedValueOnce(current).mockRejectedValueOnce("not readable");
    await expect(service.createBackup()).rejects.toThrow("未通过读回校验");
    vi.mocked(readFile).mockResolvedValueOnce(current).mockResolvedValueOnce(new Uint8Array());
    await expect(service.createBackup()).rejects.toThrow("未通过读回校验");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("does not proceed when snapshot creation, reading or cleanup fails", async () => {
    const selected = await service.selectBackup();
    db.execute.mockRejectedValueOnce("database busy");
    vi.mocked(remove).mockRejectedValueOnce("no file created");
    await expect(service.restoreBackup(selected!)).rejects.toThrow("无法创建数据库快照");
    vi.mocked(readFile).mockRejectedValueOnce("unreadable");
    await expect(service.restoreBackup(selected!)).rejects.toThrow("快照不完整");
    vi.mocked(remove).mockRejectedValueOnce("permission denied");
    await expect(service.restoreBackup(selected!)).rejects.toThrow("临时快照无法清理");
    expect(remove).toHaveBeenCalledTimes(3);
    expect(writeFile).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(db.close).not.toHaveBeenCalled();
  });

  it("allows cancellation before reading a large file or decompressing a large database", async () => {
    let resolve!: (choice: boolean) => void;
    vi.mocked(confirm).mockReturnValueOnce(new Promise<boolean>((done) => { resolve = done; })).mockResolvedValueOnce(false);
    vi.mocked(stat).mockResolvedValueOnce(fileInfo(129 * 1024 ** 2));
    const pending = service.selectBackup();
    await vi.waitFor(() => expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("129 MB"), expect.any(Object)));
    expect(readFile).not.toHaveBeenCalled();
    resolve(false);
    expect(await pending).toBeNull();
    expect(readFile).not.toHaveBeenCalled();
    vi.spyOn(archives, "backupContentSize").mockReturnValueOnce(130 * 1024 ** 2);
    const extract = vi.spyOn(archives, "readBackupArchive");
    expect(await service.selectBackup()).toBeNull();
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("解压后"), expect.any(Object));
    expect(extract).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("checks the size without blocking users who choose to open a large archive", async () => {
    vi.mocked(confirm).mockResolvedValueOnce(true);
    vi.spyOn(archives, "backupContentSize").mockReturnValueOnce(130 * 1024 ** 2);
    expect((await service.selectBackup())?.database).toEqual(incoming);
    expect(confirm).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("explains unreadable, incomplete and changed files before starting a snapshot", async () => {
    vi.mocked(stat).mockRejectedValueOnce("permission denied");
    await expect(service.selectBackup()).rejects.toThrow("读取权限");
    expect(readFile).not.toHaveBeenCalled();
    vi.mocked(readFile).mockRejectedValueOnce("not downloaded");
    await expect(service.selectBackup()).rejects.toThrow("未完整读取");
    vi.mocked(readFile).mockResolvedValueOnce(incomingZip.slice(0, -1));
    await expect(service.selectBackup()).rejects.toThrow("未完整读取");
    expect(db.execute).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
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
    const invalid = strToU8("invalid");
    vi.mocked(stat).mockResolvedValueOnce(fileInfo(invalid.length));
    vi.mocked(readFile).mockResolvedValueOnce(invalid);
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
      expect(readFile).toHaveBeenCalledTimes(3);
      expect(vi.mocked(readFile).mock.calls.filter(([name]) => name === "/backups/资料.zip")).toHaveLength(1);
      const safety = vi.mocked(writeFile).mock.calls[0][0];
      expect(writeFile).toHaveBeenCalledWith(safety, expect.any(Uint8Array), { baseDir: BaseDirectory.AppData, createNew: true });
      expect(readFile).toHaveBeenLastCalledWith(safety, { baseDir: BaseDirectory.AppData });
      expect(vi.mocked(readFile).mock.invocationCallOrder[2]).toBeLessThan(vi.mocked(invoke).mock.invocationCallOrder[0]);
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

  it("waits for the safety path notice before reload when session storage is unavailable", async () => {
    const selected = await service.selectBackup();
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload }, sessionStorage: { setItem() { throw new Error("disabled"); } } });
    try {
      let dismiss!: (button: string) => void;
      vi.mocked(message).mockReturnValueOnce(new Promise<string>((done) => { dismiss = done; }));
      const pending = service.restoreBackup(selected!);
      await vi.waitFor(() => expect(message).toHaveBeenCalledOnce());
      expect(reload).not.toHaveBeenCalled();
      dismiss("重新载入");
      const path = await pending;
      expect(message).toHaveBeenCalledWith(expect.stringContaining(path), expect.any(Object));
      expect(reload).toHaveBeenCalledOnce();
      expect(sessionStorage.getItem(RESTORE_RECEIPT)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("aborts if the safety archive cannot be written", async () => {
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("磁盘空间不足"));
    const selected = await service.selectBackup();
    await expect(service.restoreBackup(selected!)).rejects.toThrow("磁盘空间不足");
    expect(invoke).not.toHaveBeenCalled();
    expect(db.close).not.toHaveBeenCalled();
  });

  it("keeps the live database intact on a short snapshot or changed safety archive", async () => {
    const selected = await service.selectBackup();
    vi.mocked(readFile).mockResolvedValueOnce(current.slice(0, 128));
    await expect(service.restoreBackup(selected!)).rejects.toThrow("快照不完整");
    expect(writeFile).not.toHaveBeenCalled();
    vi.mocked(writeFile).mockImplementationOnce(async (name, bytes) => {
      const changed = (bytes as Uint8Array).slice();
      changed[100] ^= 1;
      written.set(String(name), changed);
    });
    await expect(service.restoreBackup(selected!)).rejects.toThrow("安全副本未通过读回校验");
    expect(invoke).not.toHaveBeenCalled();
    expect(db.close).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RESTORE_RECEIPT)).toBeNull();
    expect(remove).toHaveBeenCalledTimes(2);
  });
});
