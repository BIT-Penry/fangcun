import type { BookmarkImportResult, BookmarkImportStrategy } from "../../features/bookmarks/types";

interface NamedId { id: string; name: string }

export interface BookmarkImport {
  timestamp: string;
  strategy: BookmarkImportStrategy;
  bookmarks: { id: string; url: string; normalizedUrl: string; title: string; folders: NamedId[] }[];
}

export interface RecordWrite {
  id: string;
  mode: "create" | "update";
  timestamp: string;
  tags: NamedId[];
  data:
    | { kind: "bookmark"; url: string; normalizedUrl: string; title: string; description: string;
        faviconUrl: string | null; folders: NamedId[] }
    | { kind: "prompt"; title: string; content: string; notes: string; isFavorite: boolean }
    | { kind: "skill"; name: string; description: string; content: string; notes: string; sourceName: string;
        packageType: "markdown" | "zip"; packageData: Uint8Array | null; coverDataUrl: string | null;
        isFavorite: boolean; compatibility: string[]; resources: { path: string; kind: string; size: number }[] };
}

export interface DatabasePort {
  execute(query: string, bindValues?: unknown[]): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T[]>;
  close?(database?: string): Promise<boolean>;
  writeRecord?(request: RecordWrite): Promise<void>;
  deleteBookmarkFolder?(id: string): Promise<number>;
  importBookmarks?(request: BookmarkImport): Promise<BookmarkImportResult>;
}
