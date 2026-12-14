import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { getLegacyBackupName, initializeDatabase, resetDatabaseForTests } from "./database";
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

  it("allows retry after an initialization failure", async () => {
    const fakeDb = {} as DatabasePort;
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error("open failed"))
      .mockResolvedValueOnce(fakeDb);
    await expect(initializeDatabase(loader)).rejects.toThrow("open failed");
    await expect(initializeDatabase(loader)).resolves.toBe(fakeDb);
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
