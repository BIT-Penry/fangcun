import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import type { BookmarkImportResult } from "../../features/bookmarks/types";
import type { DatabasePort, RecordWrite } from "./types";

type DatabaseLoader = (url: string) => Promise<DatabasePort>;
let legacyBackupName: string | null = null;

export function getLegacyBackupName(): string | null {
  return legacyBackupName;
}

function rethrowNativeError(error: unknown): never {
  throw typeof error === "string" ? new Error(error) : error;
}

const defaultLoader: DatabaseLoader = async (url) => {
  // The SQL plugin runs migrations (including removal of the journal) during load.
  legacyBackupName = await invoke<string | null>("backup_legacy_database");
  const db = await Database.load(url);
  return {
    execute: (query, values) => db.execute(query, values),
    select: <T>(query: string, values?: unknown[]) => db.select<T[]>(query, values),
    close: name => db.close(name),
    writeRecord: request => invoke<void>("write_record", { request }),
    deleteBookmarkFolder: id => invoke<number>("delete_bookmark_folder", { id }).catch(rethrowNativeError),
    importBookmarks: request => invoke<BookmarkImportResult>("import_bookmarks", { request }).catch(rethrowNativeError),
  };
};
let databasePromise: Promise<DatabasePort> | null = null;

export function initializeDatabase(loader: DatabaseLoader = defaultLoader): Promise<DatabasePort> {
  databasePromise ??= loader("sqlite:fangcun.db").catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

export function resetDatabaseForTests(): void {
  databasePromise = null;
  legacyBackupName = null;
}

export function uniqueNames(values: string[]): string[] {
  const unique = new Map<string, string>();
  for (const value of values) {
    const name = value.trim();
    if (name) unique.set(name.toLocaleLowerCase(), name);
  }
  return [...unique.values()];
}

// Each SQL plugin call may use a different pooled connection. Keep the record,
// folder path and all tag changes together in one native transaction.
export async function writeRecord(db: DatabasePort, createId: () => string, input: {
  id?: string;
  timestamp: string;
  tags: string[];
  data: RecordWrite["data"];
}): Promise<string> {
  if (!db.writeRecord) throw new Error("资料保存服务不可用，请重新打开方寸");
  const id = input.id ?? createId();
  try {
    await db.writeRecord({
      id,
      mode: input.id === undefined ? "create" : "update",
      timestamp: input.timestamp,
      tags: uniqueNames(input.tags).map(name => ({ name, id: createId() })),
      data: input.data,
    });
  } catch (error) {
    rethrowNativeError(error);
  }
  return id;
}
