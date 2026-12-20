import type { Bookmark, BookmarkFolder } from "./types";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function epochSeconds(value: string): string {
  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? "" : String(Math.floor(timestamp / 1000));
}

function appendToGroup<T>(groups: Map<string | null, T[]>, id: string | null, item: T) {
  const group = groups.get(id);
  if (group) group.push(item);
  else groups.set(id, [item]);
}

export function buildBookmarkHtml(bookmarks: Bookmark[], folders: BookmarkFolder[]): string {
  const folderIds = new Set(folders.map((folder) => folder.id));
  const childrenByParent = new Map<string | null, BookmarkFolder[]>();
  const bookmarksByFolder = new Map<string | null, Bookmark[]>();

  for (const folder of folders) {
    const parentId = folder.parentId && folderIds.has(folder.parentId) ? folder.parentId : null;
    appendToGroup(childrenByParent, parentId, folder);
  }
  for (const bookmark of bookmarks) {
    const folderId = bookmark.folderId && folderIds.has(bookmark.folderId) ? bookmark.folderId : null;
    appendToGroup(bookmarksByFolder, folderId, bookmark);
  }

  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>方寸书签</TITLE>",
    "<H1>方寸书签</H1>",
    "<DL><p>",
  ];
  const renderedFolders = new Set<string>();
  const collator = new Intl.Collator("zh-CN", { numeric: true });
  const compareNames = (left: { name?: string; title?: string }, right: { name?: string; title?: string }) =>
    collator.compare(left.name ?? left.title ?? "", right.name ?? right.title ?? "");

  const renderBookmark = (bookmark: Bookmark, depth: number) => {
    const indent = "    ".repeat(depth);
    const addDate = epochSeconds(bookmark.createdAt);
    const modified = epochSeconds(bookmark.updatedAt);
    const attributes = [
      `HREF="${escapeHtml(bookmark.url)}"`,
      addDate ? `ADD_DATE="${addDate}"` : "",
      modified ? `LAST_MODIFIED="${modified}"` : "",
    ].filter(Boolean).join(" ");
    lines.push(`${indent}<DT><A ${attributes}>${escapeHtml(bookmark.title)}</A>`);
  };

  function renderLevel(parentId: string | null, depth: number) {
    for (const bookmark of (bookmarksByFolder.get(parentId) ?? []).sort(compareNames)) {
      renderBookmark(bookmark, depth);
    }
    for (const folder of (childrenByParent.get(parentId) ?? []).sort(compareNames)) {
      renderFolder(folder, depth);
    }
  }

  function renderFolder(folder: BookmarkFolder, depth: number) {
    if (renderedFolders.has(folder.id)) return;
    renderedFolders.add(folder.id);
    const indent = "    ".repeat(depth);
    lines.push(`${indent}<DT><H3>${escapeHtml(folder.name)}</H3>`);
    lines.push(`${indent}<DL><p>`);
    renderLevel(folder.id, depth + 1);
    lines.push(`${indent}</DL><p>`);
  }

  renderLevel(null, 1);
  // Cycles have no root. Recover only unreachable folders without replaying root bookmarks.
  for (const folder of folders.filter(folder => !renderedFolders.has(folder.id)).sort(compareNames)) {
    renderFolder(folder, 1);
  }
  lines.push("</DL><p>");
  return `${lines.join("\n")}\n`;
}
