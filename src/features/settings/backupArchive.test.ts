import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { backupContentSize, createBackupArchive, readBackupArchive } from "./backupArchive";

function sqliteBytes(): Uint8Array {
  const header = strToU8("SQLite format 3\0");
  const database = new Uint8Array(512);
  database.set(header);
  return database;
}

describe("backup archive", () => {
  it("round-trips the database and versioned manifest", () => {
    const archive = createBackupArchive(sqliteBytes(), "0.1.0", "2026-08-22T00:00:00.000Z");
    const restored = readBackupArchive(archive);
    expect(restored.database).toEqual(sqliteBytes());
    expect(restored.manifest).toEqual({
      formatVersion: 1,
      product: "fangcun",
      appVersion: "0.1.0",
      createdAt: "2026-08-22T00:00:00.000Z",
    });
  });

  it("rejects invalid archives", () => {
    expect(() => readBackupArchive(strToU8("not a zip"))).toThrow("不是有效的 ZIP");
  });

  it("estimates only the required entries, ignoring unrelated files during restore", () => {
    const manifest = strToU8(JSON.stringify({
      formatVersion: 1, product: "fangcun", appVersion: "0.1.0", createdAt: "2026-08-22T00:00:00.000Z",
    }));
    const archive = zipSync({ "manifest.json": manifest, "fangcun.db": sqliteBytes(), "extra.txt": strToU8("unrelated") });
    expect(backupContentSize(archive)).toBe(512 + manifest.length);
    expect(readBackupArchive(archive).database).toEqual(sqliteBytes());
    expect(() => backupContentSize(zipSync({ "manifest.json": manifest }))).toThrow("缺少数据库");
  });

  it("rejects a truncated database even when its header is intact", () => {
    const archive = createBackupArchive(sqliteBytes().slice(0, 128), "0.2.0", "2026-08-22T00:00:00.000Z");
    expect(() => readBackupArchive(archive)).toThrow("数据库文件无效");
  });
});
