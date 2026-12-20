import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join, tempDir } from "@tauri-apps/api/path";
import { confirm, message, open, save } from "@tauri-apps/plugin-dialog";
import { BaseDirectory, readFile, remove, stat, writeFile } from "@tauri-apps/plugin-fs";
import type { DatabasePort } from "../../shared/db/types";
import { backupContentSize, createBackupArchive, isDatabaseFile, readBackupArchive } from "./backupArchive";

export type SelectedBackup = ReturnType<typeof readBackupArchive> & { name: string };
export const RESTORE_RECEIPT = "fangcun:restore:safety-path";
const LARGE_BACKUP = 128 * 1024 * 1024;

function confirmSize(bytes: number, label: string) {
  const size = Math.ceil(bytes / 1024 / 1024);
  return confirm(`${label}约 ${size} MB，检查时会占用较多内存，可能需要等待。检查不会替换当前资料。`, {
    title: "继续读取大型备份？", kind: "warning", okLabel: "继续读取", cancelLabel: "取消",
  });
}

function matchesArchive(saved: Uint8Array, archive: Uint8Array): boolean {
  if (saved.length !== archive.length) return false;
  for (let index = 0; index < saved.length; index++) {
    if (saved[index] !== archive[index]) return false;
  }
  return true;
}

// Writing the file alone is not proof it contains the complete archive. Check
// what the filesystem returns before reporting success or replacing live data.
async function writeChecked(path: string, archive: Uint8Array, safety: boolean) {
  const options = safety ? { baseDir: BaseDirectory.AppData } : undefined;
  try {
    if (safety) await writeFile(path, archive, { ...options, createNew: true });
    else await writeFile(path, archive);
  } catch {
    throw new Error(safety
      ? "安全副本写入失败，可能是磁盘空间不足或目录不可写。当前资料未被替换。"
      : "创建备份失败，请检查磁盘空间和目标目录的写入权限");
  }
  const saved = await readFile(path, options).catch(() => null);
  if (!saved || !matchesArchive(saved, archive)) {
    throw new Error(safety
      ? "安全副本未通过读回校验，当前资料未被替换。请检查磁盘空间和目录权限后重试。"
      : "备份已写入但未通过读回校验。请保留原资料，换一个目录重新备份。");
  }
}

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
    await writeChecked(target, archive, false);
    return target;
  }

  async selectBackup(): Promise<SelectedBackup | null> {
    const source = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "方寸备份", extensions: ["zip"] }],
    });
    if (!source || Array.isArray(source)) return null;
    const info = await stat(source).catch(() => null);
    if (!info?.isFile) throw new Error("无法读取备份文件，请检查文件位置和读取权限");
    const large = info.size > LARGE_BACKUP;
    if (large && !(await confirmSize(info.size, "备份文件"))) return null;
    const bytes = await readFile(source).catch(() => null);
    if (!bytes || bytes.length !== info.size) throw new Error("备份文件未完整读取，请检查文件是否已下载完成并重新选择");
    const expanded = backupContentSize(bytes);
    if (!large && expanded > LARGE_BACKUP && !(await confirmSize(expanded, "备份解压后"))) return null;
    const archive = readBackupArchive(bytes);
    return { ...archive, name: source.split(/[/\\]/).pop() || source };
  }

  async restoreBackup(incoming: SelectedBackup): Promise<string> {
    const current = await this.snapshotDatabase();
    const safetyName = `fangcun-before-restore-${timestampForFilename()}-${crypto.randomUUID()}.zip`;
    const safetyPath = await join(await appDataDir(), safetyName);
    const safetyArchive = createBackupArchive(current, await getVersion(), new Date().toISOString());
    await writeChecked(safetyName, safetyArchive, true);

    try {
      await invoke<void>("restore_database", incoming.database);
    } catch (error) {
      throw typeof error === "string" ? new Error(error) : error;
    }
    try {
      window.sessionStorage.setItem(RESTORE_RECEIPT, safetyPath);
    } catch {
      const receipt = `恢复成功。恢复前的安全副本已保存至 ${safetyPath}`;
      await message(receipt, { title: "恢复完成", buttons: { ok: "重新载入" } }).catch(() => window.alert(receipt));
    }
    window.location.reload();
    return safetyPath;
  }

  private async snapshotDatabase(): Promise<Uint8Array> {
    const temporaryPath = await join(await tempDir(), `fangcun-snapshot-${crypto.randomUUID()}.db`);
    try {
      await this.db.execute("VACUUM INTO $1", [temporaryPath]);
    } catch {
      try { await remove(temporaryPath); } catch { /* VACUUM may not have created a file */ }
      throw new Error("无法创建数据库快照，请检查可用空间并关闭其他方寸窗口后重试。");
    }
    const bytes = await readFile(temporaryPath).catch(() => null);
    try {
      await remove(temporaryPath);
    } catch {
      throw new Error("临时快照无法清理，已停止操作。请检查临时目录权限后重试。");
    }
    if (!bytes || !isDatabaseFile(bytes)) throw new Error("数据库快照不完整，已停止操作。请检查可用空间后重试。");
    return bytes;
  }
}
