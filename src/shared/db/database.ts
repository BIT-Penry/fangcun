import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import type { DatabasePort } from "./types";

type DatabaseLoader = (url: string) => Promise<DatabasePort>;
let legacyBackupName: string | null = null;

export function getLegacyBackupName(): string | null {
  return legacyBackupName;
}

const defaultLoader: DatabaseLoader = async (url) => {
  // The SQL plugin runs migrations (including removal of the journal) during load.
  legacyBackupName = await invoke<string | null>("backup_legacy_database");
  return Database.load(url) as Promise<DatabasePort>;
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
