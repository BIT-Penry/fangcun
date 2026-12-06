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

interface ImportExistingBookmarkRow {
  id: string;
  normalized_url: string;
  title: string;
  description: string;
  favicon_url: string | null;
  folder_id: string | null;
  updated_at: string;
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

function isDuplicateUrlError(error: unknown): boolean {
  return error instanceof Error
    && error.message.includes("UNIQUE constraint failed: bookmarks.normalized_url");
}

function cleanTags(tags: string[]): string[] {
  const unique = new Map<string, string>();
  for (const tag of tags) {
    const name = tag.trim();
    if (name) unique.set(name.toLocaleLowerCase(), name);
  }
  return [...unique.values()];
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
    const normalizedUrl = normalizeBookmarkUrl(input.url);
    const timestamp = this.now();
    try {
      const folderId = await this.ensureFolder(input.folderName, timestamp);
      const bookmarkId = this.createId();
      await this.db.execute(
        `INSERT INTO bookmarks(
           id, url, normalized_url, title, description, favicon_url, folder_id, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [
          bookmarkId,
          input.url.trim(),
          normalizedUrl,
          input.title.trim() || bookmarkHostname(input.url),
          input.description.trim(),
          input.faviconUrl.trim() || null,
          folderId,
          timestamp,
        ],
      );
      await this.replaceTags(bookmarkId, input.tags, timestamp);
      notifyBookmarksChanged();
    } catch (error) {
      if (isDuplicateUrlError(error)) throw new DuplicateBookmarkError();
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

  async updateBookmark(id: string, input: BookmarkInput): Promise<void> {
    const normalizedUrl = normalizeBookmarkUrl(input.url);
    const timestamp = this.now();
    try {
      const folderId = await this.ensureFolder(input.folderName, timestamp);
      const result = await this.db.execute(
        `UPDATE bookmarks
         SET url = $1, normalized_url = $2, title = $3, description = $4,
             favicon_url = $5, folder_id = $6, updated_at = $7
         WHERE id = $8`,
        [
          input.url.trim(),
          normalizedUrl,
          input.title.trim() || bookmarkHostname(input.url),
          input.description.trim(),
          input.faviconUrl.trim() || null,
          folderId,
          timestamp,
          id,
        ],
      );
      if (result.rowsAffected === 0) throw new Error("要编辑的书签不存在");
      await this.replaceTags(id, input.tags, timestamp);
      notifyBookmarksChanged();
    } catch (error) {
      if (isDuplicateUrlError(error)) throw new DuplicateBookmarkError();
      throw error;
    }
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
    const folders = await this.db.select<{ id: string }>(
      `WITH RECURSIVE descendants(id) AS (
         SELECT id FROM bookmark_folders WHERE id = $1
         UNION ALL
         SELECT folder.id FROM bookmark_folders folder
         JOIN descendants parent ON folder.parent_id = parent.id
       )
       SELECT id FROM descendants`,
      [id],
    );
    if (folders.length === 0) throw new Error("要删除的文件夹不存在");
    const folderPlaceholders = folders.map((_, index) => `$${index + 1}`).join(", ");
    const folderIds = folders.map((folder) => folder.id);
    const bookmarks = await this.db.select<{ id: string }>(
      `SELECT id FROM bookmarks WHERE folder_id IN (${folderPlaceholders})`,
      folderIds,
    );
    await this.db.execute(
      `DELETE FROM bookmark_folders WHERE id IN (${folderPlaceholders})`,
      folderIds,
    );
    if (bookmarks.length > 0) {
      const bookmarkPlaceholders = bookmarks.map((_, index) => `$${index + 1}`).join(", ");
      await this.db.execute(
        `DELETE FROM bookmarks WHERE id IN (${bookmarkPlaceholders})`,
        bookmarks.map((bookmark) => bookmark.id),
      );
      notifyBookmarksChanged();
    }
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
    const result: BookmarkImportResult = { importedCount: 0, updatedCount: 0, skippedCount: 0, enrichmentTargets: [] };
    const timestamp = this.now();
    const createdBookmarkIds: string[] = [];
    const createdFolderIds: string[] = [];
    const updatedBookmarks: {
      id: string; title: string; folderId: string | null; updatedAt: string;
    }[] = [];
    try {
      const existingByUrl = new Map<string, ImportExistingBookmarkRow>();
      for (let offset = 0; offset < bookmarks.length; offset += 400) {
        const normalizedUrls = bookmarks.slice(offset, offset + 400).map((bookmark) => bookmark.normalizedUrl);
        if (normalizedUrls.length === 0) continue;
        const placeholders = normalizedUrls.map((_, index) => `$${index + 1}`).join(", ");
        const rows = await this.db.select<ImportExistingBookmarkRow>(
          `SELECT id, normalized_url, title, description, favicon_url, folder_id, updated_at
           FROM bookmarks WHERE normalized_url IN (${placeholders})`,
          normalizedUrls,
        );
        rows.forEach((row) => existingByUrl.set(row.normalized_url, row));
      }

      const folderRows = await this.db.select<FolderRow>(
        "SELECT id, name, parent_id FROM bookmark_folders",
      );
      const folderIdsByParentAndName = new Map<string, string>();
      const folderKey = (parentId: string | null, name: string) => `${parentId ?? ""}\u0000${name.toLocaleLowerCase()}`;
      folderRows.forEach((folder) => folderIdsByParentAndName.set(folderKey(folder.parent_id, folder.name), folder.id));
      const ensureImportedFolderPath = async (path: string[]) => {
        let parentId: string | null = null;
        for (const input of path) {
          const name = input.trim();
          if (!name) continue;
          const key = folderKey(parentId, name);
          const existingId = folderIdsByParentAndName.get(key);
          if (existingId) {
            parentId = existingId;
            continue;
          }
          const id = this.createId();
          await this.db.execute(
            `INSERT INTO bookmark_folders(id, parent_id, name, sort_order, created_at, updated_at)
             VALUES ($1, $2, $3, 0, $4, $4)`,
            [id, parentId, name, timestamp],
          );
          createdFolderIds.push(id);
          folderIdsByParentAndName.set(key, id);
          parentId = id;
        }
        return parentId;
      };

      for (const bookmark of bookmarks) {
        const existing = existingByUrl.get(bookmark.normalizedUrl);
        if (existing) {
          if (strategy === "skip") {
            result.skippedCount += 1;
            continue;
          }
          const folderId = await ensureImportedFolderPath(bookmark.folderPath);
          updatedBookmarks.push({
            id: existing.id,
            title: existing.title,
            folderId: existing.folder_id,
            updatedAt: existing.updated_at,
          });
          await this.db.execute(
            `UPDATE bookmarks
             SET title = CASE WHEN TRIM(title) = '' THEN $1 ELSE title END,
                 folder_id = COALESCE(folder_id, $2), updated_at = $3
             WHERE id = $4`,
            [bookmark.title, folderId, timestamp, existing.id],
          );
          result.updatedCount += 1;
          if (!(existing.description ?? "").trim() || !existing.favicon_url) {
            result.enrichmentTargets.push({ id: existing.id, url: bookmark.url });
          }
          continue;
        }
        const folderId = await ensureImportedFolderPath(bookmark.folderPath);
        const id = this.createId();
        await this.db.execute(
          `INSERT INTO bookmarks(
             id, url, normalized_url, title, description, favicon_url, folder_id, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, '', NULL, $5, $6, $6)`,
          [id, bookmark.url, bookmark.normalizedUrl, bookmark.title, folderId, timestamp],
        );
        createdBookmarkIds.push(id);
        result.importedCount += 1;
        result.enrichmentTargets.push({ id, url: bookmark.url });
      }
      notifyBookmarksChanged();
      return result;
    } catch (error) {
      for (const bookmark of updatedBookmarks.reverse()) {
        try {
          await this.db.execute(
            "UPDATE bookmarks SET title = $1, folder_id = $2, updated_at = $3 WHERE id = $4",
            [bookmark.title, bookmark.folderId, bookmark.updatedAt, bookmark.id],
          );
        } catch { /* best-effort rollback */ }
      }
      for (const id of createdBookmarkIds.reverse()) {
        try { await this.db.execute("DELETE FROM bookmarks WHERE id = $1", [id]); } catch { /* best-effort rollback */ }
      }
      for (const id of createdFolderIds.reverse()) {
        try { await this.db.execute("DELETE FROM bookmark_folders WHERE id = $1", [id]); } catch { /* best-effort rollback */ }
      }
      throw error;
    }
  }

  private async ensureFolder(nameInput: string, timestamp: string): Promise<string | null> {
    const path = nameInput.split(/[\\/]/).map((name) => name.trim()).filter(Boolean);
    return this.ensureFolderPath(path, timestamp, []);
  }

  private async ensureFolderPath(path: string[], timestamp: string, createdIds: string[]): Promise<string | null> {
    let parentId: string | null = null;
    for (const input of path) {
      const name = input.trim();
      if (!name) continue;
      const rows: { id: string }[] = await this.db.select<{ id: string }>(
        `SELECT id FROM bookmark_folders
         WHERE name = $1 COLLATE NOCASE
           AND (($2 IS NULL AND parent_id IS NULL) OR parent_id = $2)
         LIMIT 1`,
        [name, parentId],
      );
      const existing: { id: string } | undefined = rows[0];
      if (existing) {
        parentId = existing.id;
        continue;
      }
      const id = this.createId();
      await this.db.execute(
        `INSERT INTO bookmark_folders(id, parent_id, name, sort_order, created_at, updated_at)
         VALUES ($1, $2, $3, 0, $4, $4)`,
        [id, parentId, name, timestamp],
      );
      createdIds.push(id);
      parentId = id;
    }
    return parentId;
  }

  private async replaceTags(bookmarkId: string, tags: string[], timestamp: string): Promise<void> {
    await this.db.execute("DELETE FROM bookmark_tag_links WHERE bookmark_id = $1", [bookmarkId]);
    for (const name of cleanTags(tags)) {
      const proposedId = this.createId();
      await this.db.execute(
        `INSERT INTO bookmark_tags(id, name, color, created_at, updated_at)
         VALUES ($1, $2, NULL, $3, $3)
         ON CONFLICT(name) DO NOTHING`,
        [proposedId, name, timestamp],
      );
      const [tag] = await this.db.select<{ id: string }>(
        "SELECT id FROM bookmark_tags WHERE name = $1 COLLATE NOCASE LIMIT 1",
        [name],
      );
      if (!tag) throw new Error("无法保存书签标签");
      await this.db.execute(
        "INSERT INTO bookmark_tag_links(bookmark_id, tag_id) VALUES ($1, $2)",
        [bookmarkId, tag.id],
      );
    }
  }

}
