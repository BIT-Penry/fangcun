import { cacheNewBookmarkIcon } from "./siteIcons";
import { writeRecord } from "../../shared/db/database";
import type { DatabasePort } from "../../shared/db/types";
import type {
  Bookmark, BookmarkFolder, BookmarkImportResult, BookmarkImportStrategy,
  BookmarkInput, BookmarksStore, ImportedBookmark,
} from "./types";
import { bookmarkHostname, normalizeBookmarkUrl } from "./url";
import { likePattern } from "../../shared/db/search";

interface BookmarkRow {
  id: string;
  url: string;
  normalized_url: string;
  title: string;
  description: string;
  favicon_url: string | null;
  folder_id: string | null;
  folder_name: string | null;
  pinned_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface TagLinkRow {
  bookmark_id: string;
  name: string;
}

interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
}

interface BookmarkSearchRow extends BookmarkRow {
  tag_names: string | null;
}

export class DuplicateBookmarkError extends Error {
  constructor() {
    super("这个网址已经收藏过了");
    this.name = "DuplicateBookmarkError";
  }
}

function cleanFolderName(nameInput: string): string {
  const name = nameInput.trim();
  if (!name) throw new Error("请输入文件夹名称");
  if (/[\\/]/.test(name)) throw new Error("文件夹名称不能包含 / 或 \\");
  return name;
}

function notifyBookmarksChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fangcun:bookmarks-changed"));
  }
}

export class BookmarksRepository implements BookmarksStore {
  constructor(
    private readonly db: DatabasePort,
    private readonly createId: () => string = () => crypto.randomUUID(),
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async listBookmarks(): Promise<Bookmark[]> {
    const rows = await this.db.select<BookmarkRow>(
      `SELECT b.id, b.url, b.normalized_url, b.title, b.description, b.favicon_url,
              b.folder_id, f.name AS folder_name, b.pinned_at, b.created_at, b.updated_at
       FROM bookmarks b
       LEFT JOIN bookmark_folders f ON f.id = b.folder_id
       ORDER BY b.updated_at DESC`,
    );
    const tagRows = await this.db.select<TagLinkRow>(
      `SELECT l.bookmark_id, t.name
       FROM bookmark_tag_links l
       JOIN bookmark_tags t ON t.id = l.tag_id
       ORDER BY t.name COLLATE NOCASE`,
    );
    const tagsByBookmark = new Map<string, string[]>();
    for (const tag of tagRows) {
      const names = tagsByBookmark.get(tag.bookmark_id) ?? [];
      names.push(tag.name);
      tagsByBookmark.set(tag.bookmark_id, names);
    }
    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      normalizedUrl: row.normalized_url,
      title: row.title,
      description: row.description,
      faviconUrl: row.favicon_url,
      folderId: row.folder_id,
      folderName: row.folder_name,
      tags: tagsByBookmark.get(row.id) ?? [],
      pinnedAt: row.pinned_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async listFolders(): Promise<BookmarkFolder[]> {
    const rows = await this.db.select<FolderRow>(
      `SELECT id, name, parent_id
       FROM bookmark_folders
       ORDER BY sort_order, name COLLATE NOCASE`,
    );
    return rows.map((row) => ({ id: row.id, name: row.name, parentId: row.parent_id }));
  }

  async searchBookmarks(query: string, limit = 5): Promise<Bookmark[]> {
    const pattern = likePattern(query.trim());
    const rows = await this.db.select<BookmarkSearchRow>(
      `SELECT b.id, b.url, b.normalized_url, b.title, b.description, b.favicon_url,
              b.folder_id, f.name AS folder_name, b.pinned_at, b.created_at, b.updated_at,
              GROUP_CONCAT(t.name, CHAR(31)) AS tag_names
       FROM bookmarks b
       LEFT JOIN bookmark_folders f ON f.id = b.folder_id
       LEFT JOIN bookmark_tag_links l ON l.bookmark_id = b.id
       LEFT JOIN bookmark_tags t ON t.id = l.tag_id
       WHERE b.title LIKE $1 ESCAPE '\\' OR b.description LIKE $1 ESCAPE '\\'
          OR b.url LIKE $1 ESCAPE '\\' OR f.name LIKE $1 ESCAPE '\\'
          OR t.name LIKE $1 ESCAPE '\\'
       GROUP BY b.id
       ORDER BY b.updated_at DESC
       LIMIT $2`,
      [pattern, limit],
    );
    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      normalizedUrl: row.normalized_url,
      title: row.title,
      description: row.description,
      faviconUrl: row.favicon_url,
      folderId: row.folder_id,
      folderName: row.folder_name,
      tags: row.tag_names?.split(String.fromCharCode(31)).filter(Boolean) ?? [],
      pinnedAt: row.pinned_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async countExistingBookmarks(normalizedUrls: string[]): Promise<number> {
    let count = 0;
    for (let offset = 0; offset < normalizedUrls.length; offset += 400) {
      const batch = normalizedUrls.slice(offset, offset + 400);
      if (batch.length === 0) continue;
      const placeholders = batch.map((_, index) => `$${index + 1}`).join(", ");
      const [row] = await this.db.select<{ count: number }>(
        `SELECT COUNT(*) AS count FROM bookmarks WHERE normalized_url IN (${placeholders})`,
        batch,
      );
      count += row?.count ?? 0;
    }
    return count;
  }

  async createBookmark(input: BookmarkInput): Promise<void> {
    await this.saveBookmark(input);
    // The bookmark is durable before any site request. Bulk imports use a separate, local-only path.
    void cacheNewBookmarkIcon(input);
  }

  async updateBookmark(id: string, input: BookmarkInput): Promise<void> {
    await this.saveBookmark(input, id);
  }

  private async saveBookmark(input: BookmarkInput, id?: string): Promise<void> {
    const normalizedUrl = normalizeBookmarkUrl(input.url);
    const folders = input.folderName.split(/[\\/]/).map(name => name.trim()).filter(Boolean)
      .map(name => ({ id: this.createId(), name }));
    try {
      await writeRecord(this.db, this.createId, {
        id, timestamp: this.now(), tags: input.tags,
        data: {
          kind: "bookmark", url: input.url.trim(), normalizedUrl,
          title: input.title.trim() || bookmarkHostname(input.url), description: input.description.trim(),
          faviconUrl: input.faviconUrl.trim() || null, folders,
        },
      });
      notifyBookmarksChanged();
    } catch (error) {
      if (error instanceof Error && error.message === "duplicate-bookmark") throw new DuplicateBookmarkError();
      throw error;
    }
  }

  async createFolder(nameInput: string, parentId: string | null): Promise<string> {
    const name = cleanFolderName(nameInput);
    const [existing] = await this.db.select<{ id: string }>(
      `SELECT id FROM bookmark_folders
       WHERE name = $1 COLLATE NOCASE
         AND (($2 IS NULL AND parent_id IS NULL) OR parent_id = $2)
       LIMIT 1`,
      [name, parentId],
    );
    if (existing) throw new Error("当前位置已有同名文件夹");
    const id = this.createId();
    const timestamp = this.now();
    await this.db.execute(
      `INSERT INTO bookmark_folders(id, parent_id, name, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, 0, $4, $4)`,
      [id, parentId, name, timestamp],
    );
    return id;
  }

  async renameFolder(id: string, nameInput: string): Promise<void> {
    const name = cleanFolderName(nameInput);
    const [folder] = await this.db.select<{ parent_id: string | null }>(
      "SELECT parent_id FROM bookmark_folders WHERE id = $1 LIMIT 1",
      [id],
    );
    if (!folder) throw new Error("要重命名的文件夹不存在");
    const [existing] = await this.db.select<{ id: string }>(
      `SELECT id FROM bookmark_folders
       WHERE id <> $1 AND name = $2 COLLATE NOCASE
         AND (($3 IS NULL AND parent_id IS NULL) OR parent_id = $3)
       LIMIT 1`,
      [id, name, folder.parent_id],
    );
    if (existing) throw new Error("当前位置已有同名文件夹");
    const result = await this.db.execute(
      "UPDATE bookmark_folders SET name = $1, updated_at = $2 WHERE id = $3",
      [name, this.now(), id],
    );
    if (result.rowsAffected === 0) throw new Error("要重命名的文件夹不存在");
  }

  async deleteBookmark(id: string): Promise<void> {
    await this.db.execute("DELETE FROM bookmarks WHERE id = $1", [id]);
    notifyBookmarksChanged();
  }

  async setBookmarkPinned(id: string, pinned: boolean): Promise<void> {
    const pinnedAt = pinned ? this.now() : null;
    const result = await this.db.execute(
      "UPDATE bookmarks SET pinned_at = $1 WHERE id = $2",
      [pinnedAt, id],
    );
    if (result.rowsAffected === 0) throw new Error("要置顶的书签不存在");
    notifyBookmarksChanged();
  }

  async deleteFolder(id: string): Promise<void> {
    if (!this.db.deleteBookmarkFolder) throw new Error("文件夹删除服务不可用，请重新打开方寸");
    const removed = await this.db.deleteBookmarkFolder(id);
    if (removed > 0) notifyBookmarksChanged();
  }

  async moveBookmark(id: string, folderId: string | null): Promise<void> {
    const result = await this.db.execute(
      "UPDATE bookmarks SET folder_id = $1, updated_at = $2 WHERE id = $3",
      [folderId, this.now(), id],
    );
    if (result.rowsAffected === 0) throw new Error("要移动的书签不存在");
  }

  async updateBookmarkMetadata(id: string, description: string | null, faviconUrl: string | null): Promise<void> {
    const result = await this.db.execute(
      `UPDATE bookmarks
       SET description = CASE WHEN TRIM(description) = '' THEN COALESCE($1, description) ELSE description END,
           favicon_url = COALESCE(favicon_url, $2), updated_at = $3
       WHERE id = $4`,
      [description, faviconUrl, this.now(), id],
    );
    if (result.rowsAffected === 0) throw new Error("要补全的书签不存在");
  }

  async moveFolder(id: string, parentId: string | null): Promise<void> {
    if (id === parentId) throw new Error("不能把文件夹移动到自身");
    if (parentId) {
      const descendants = await this.db.select<{ id: string }>(
        `WITH RECURSIVE descendants(id) AS (
           SELECT id FROM bookmark_folders WHERE id = $1
           UNION ALL
           SELECT folder.id FROM bookmark_folders folder
           JOIN descendants parent ON folder.parent_id = parent.id
         )
         SELECT id FROM descendants WHERE id = $2 LIMIT 1`,
        [id, parentId],
      );
      if (descendants.length > 0) throw new Error("不能把文件夹移动到自己的子目录");
    }
    const result = await this.db.execute(
      "UPDATE bookmark_folders SET parent_id = $1, updated_at = $2 WHERE id = $3",
      [parentId, this.now(), id],
    );
    if (result.rowsAffected === 0) throw new Error("要移动的文件夹不存在");
  }

  async importBookmarks(bookmarks: ImportedBookmark[], strategy: BookmarkImportStrategy): Promise<BookmarkImportResult> {
    if (!this.db.importBookmarks) throw new Error("书签导入服务不可用，请重新打开方寸");
    const result = await this.db.importBookmarks({
      timestamp: this.now(),
      strategy,
      bookmarks: bookmarks.map(({ url, normalizedUrl, title, folderPath }) => {
        const folders = folderPath.map(name => name.trim()).filter(Boolean)
          .map(name => ({ id: this.createId(), name }));
        return { id: this.createId(), url, normalizedUrl, title, folders };
      }),
    });
    notifyBookmarksChanged();
    return result;
  }
}
