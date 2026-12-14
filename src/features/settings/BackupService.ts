import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join, tempDir } from "@tauri-apps/api/path";
import { open, save } from "@tauri-apps/plugin-dialog";
import { BaseDirectory, readFile, remove, writeFile } from "@tauri-apps/plugin-fs";
import type { DatabasePort } from "../../shared/db/types";
import { createBackupArchive, readBackupArchive } from "./backupArchive";

export type SelectedBackup = ReturnType<typeof readBackupArchive> & { name: string };
export const RESTORE_RECEIPT = "fangcun:restore:safety-path";

function timestampForFilename(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z").replace("T", "-");
}

export class BackupService {
  constructor(private readonly db: DatabasePort) {}

  async getAppInfo(): Promise<{ version: string; dataLocation: string }> {
    const [version, dataLocation] = await Promise.all([getVersion(), appDataDir()]);
    return { version, dataLocation };
  }

  async createBackup(): Promise<string | null> {
    const target = await save({
      defaultPath: `fangcun-backup-${timestampForFilename()}.zip`,
      filters: [{ name: "方寸备份", extensions: ["zip"] }],
    });
    if (!target) return null;
    const database = await this.snapshotDatabase();
    const archive = createBackupArchive(database, await getVersion(), new Date().toISOString());
    await writeFile(target, archive);
    return target;
  }

  async selectBackup(): Promise<SelectedBackup | null> {
    const source = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "方寸备份", extensions: ["zip"] }],
    });
    if (!source || Array.isArray(source)) return null;
    const archive = readBackupArchive(await readFile(source));
    return { ...archive, name: source.split(/[/\\]/).pop() || source };
  }

  async restoreBackup(incoming: SelectedBackup): Promise<string> {
    const current = await this.snapshotDatabase();
    const safetyName = `fangcun-before-restore-${timestampForFilename()}-${crypto.randomUUID()}.zip`;
    const safetyPath = await join(await appDataDir(), safetyName);
    const safetyArchive = createBackupArchive(current, await getVersion(), new Date().toISOString());
    await writeFile(safetyName, safetyArchive, { baseDir: BaseDirectory.AppData });

    try {
      await invoke<void>("restore_database", incoming.database);
    } catch (error) {
      throw typeof error === "string" ? new Error(error) : error;
    }
    try {
      window.sessionStorage.setItem(RESTORE_RECEIPT, safetyPath);
    } catch {
      window.alert(`恢复成功。恢复前的安全副本已保存至 ${safetyPath}`);
    }
    window.location.reload();
    return safetyPath;
  }

  private async snapshotDatabase(): Promise<Uint8Array> {
    const temporaryPath = await join(await tempDir(), `fangcun-snapshot-${crypto.randomUUID()}.db`);
    try {
      await this.db.execute("VACUUM INTO $1", [temporaryPath]);
      return await readFile(temporaryPath);
    } finally {
      try { await remove(temporaryPath); } catch { /* snapshot may not have been created */ }
    }
  }
}
