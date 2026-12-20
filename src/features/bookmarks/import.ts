import type { BookmarkImportPreview, ImportedBookmark } from "./types";
import { normalizeBookmarkUrl } from "./url";

function directChild(element: Element, selector: string): Element | null {
  return Array.from(element.children).find((child) => child.matches(selector)) ?? null;
}

export function parseBookmarkHtml(html: string): BookmarkImportPreview {
  // Parse into inert template contents. Never mount them or load embedded images or frames.
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content.querySelector("dl");
  if (!root) throw new Error("没有找到浏览器书签列表，请选择 Bookmark HTML 文件");

  const bookmarks: ImportedBookmark[] = [];
  const occupiedPaths = new Set<string[]>();
  const seen = new Set<string>();
  let invalidCount = 0;
  let duplicateInFileCount = 0;

  const addBookmark = (anchor: Element, path: string[]) => {
    const url = anchor.getAttribute("href")?.trim() ?? "";
    try {
      const normalizedUrl = normalizeBookmarkUrl(url);
      if (seen.has(normalizedUrl)) {
        duplicateInFileCount += 1;
        return;
      }
      seen.add(normalizedUrl);
      bookmarks.push({
        url,
        normalizedUrl,
        title: anchor.textContent?.trim() || new URL(normalizedUrl).hostname,
        folderPath: path,
      });
      occupiedPaths.add(path);
    } catch {
      invalidCount += 1;
    }
  };

  const parseList = (list: Element, path: string[]) => {
    const entries = Array.from(list.children).flatMap((child) =>
      child.tagName.toLowerCase() === "p" ? Array.from(child.children) : [child]);
    // Browsers may put a folder's list inside DT, inside its DD note, or after both.
    // Only the next list belongs to that folder. Unnamed folders keep the parent path.
    let pendingPath = path;
    for (const entry of entries) {
      if (entry.tagName === "DT") {
        const name = directChild(entry, "h3")?.textContent?.trim();
        pendingPath = name ? [...path, name] : path;
        const anchor = directChild(entry, "a");
        if (anchor) addBookmark(anchor, path);
      }
      if (entry.tagName === "DL") {
        parseList(entry, pendingPath);
        pendingPath = path;
      } else if (entry.tagName === "DT" || entry.tagName === "DD") {
        for (const child of entry.children) {
          if (child.tagName !== "DL") continue;
          parseList(child, pendingPath);
          pendingPath = path;
        }
      }
    }
  };

  parseList(root, []);
  // The importer creates only paths carried by valid links. Match its lowercase
  // lookup per parent without treating separators inside names as path boundaries.
  const folders = new Map<string, string[]>();
  for (const path of occupiedPaths) {
    const names = path.map(name => name.toLowerCase());
    for (let depth = 1; depth <= path.length; depth++) {
      const key = JSON.stringify(names.slice(0, depth));
      if (!folders.has(key)) folders.set(key, path.slice(0, depth));
    }
  }
  return { bookmarks, folderPaths: [...folders.values()], invalidCount, duplicateInFileCount, existingCount: 0 };
}
