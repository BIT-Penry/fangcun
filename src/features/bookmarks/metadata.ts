import { invoke } from "@tauri-apps/api/core";

export interface BookmarkMetadata {
  title: string | null;
  description: string | null;
  faviconUrl: string | null;
  aiEnhanced: boolean;
  warning: string | null;
}

export function fetchBookmarkMetadata(url: string): Promise<BookmarkMetadata> {
  return invoke<BookmarkMetadata>("fetch_bookmark_metadata", { url });
}

export type BookmarkRecipient = { name: string; endpoint: string };

export function fetchAiBookmarkMetadata(url: string, recipient: BookmarkRecipient): Promise<BookmarkMetadata> {
  return invoke<BookmarkMetadata>("fetch_ai_bookmark_metadata", { url, recipient });
}

export function fetchImportBookmarkMetadata(url: string, recipient?: BookmarkRecipient): Promise<BookmarkMetadata> {
  return invoke<BookmarkMetadata>("fetch_import_bookmark_metadata", { url, recipient });
}
