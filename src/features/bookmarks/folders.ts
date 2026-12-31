import type { BookmarkFolder } from "./types";

export const UNFILED_SCOPE = "__root__";

export interface BookmarkFolderOption {
  id: string;
  path: string;
  depth: number;
}

const zhFolderCollator = new Intl.Collator("zh-CN");

function resolveFolderMeta(folders: readonly BookmarkFolder[]): Map<string, { path: string; depth: number }> {
  const byId = new Map<string, BookmarkFolder>();
  for (const folder of folders) byId.set(folder.id, folder);

  const memo = new Map<string, { path: string; depth: number }>();
  for (const start of folders) {
    if (memo.has(start.id)) continue;
    const chain: BookmarkFolder[] = [];
    const inChain = new Set<string>();
    let cursor: BookmarkFolder | undefined = start;
    while (cursor && !memo.has(cursor.id) && !inChain.has(cursor.id)) {
      inChain.add(cursor.id);
      chain.push(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    let parentMeta = cursor ? memo.get(cursor.id) ?? null : null;
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const folder = chain[index];
      const meta = parentMeta
        ? { path: `${parentMeta.path} / ${folder.name}`, depth: parentMeta.depth + 1 }
        : { path: folder.name, depth: 0 };
      memo.set(folder.id, meta);
      parentMeta = meta;
    }
  }
  return memo;
}

export function buildBookmarkFolderOptions(folders: BookmarkFolder[]): BookmarkFolderOption[] {
  const metaById = resolveFolderMeta(folders);
  return folders.map((folder) => {
    const meta = metaById.get(folder.id) ?? { path: folder.name, depth: 0 };
    return { id: folder.id, path: meta.path, depth: meta.depth };
  }).sort((a, b) => zhFolderCollator.compare(a.path, b.path));
}

export function folderPathById(folders: BookmarkFolder[]): Map<string, string> {
  const metaById = resolveFolderMeta(folders);
  const paths = new Map<string, string>();
  for (const [id, meta] of metaById) paths.set(id, meta.path);
  return paths;
}

export function groupFoldersByParent(folders: readonly BookmarkFolder[]): Map<string | null, BookmarkFolder[]> {
  const folderIds = new Set<string>();
  for (const folder of folders) folderIds.add(folder.id);
  const map = new Map<string | null, BookmarkFolder[]>();
  for (const folder of folders) {
    const parent = folder.parentId && folderIds.has(folder.parentId) ? folder.parentId : null;
    const bucket = map.get(parent);
    if (bucket) bucket.push(folder);
    else map.set(parent, [folder]);
  }
  return map;
}

export function groupBookmarksByFolder<T extends { folderId: string | null }>(
  bookmarks: readonly T[],
): Map<string | null, T[]> {
  const map = new Map<string | null, T[]>();
  for (const bookmark of bookmarks) {
    const bucket = map.get(bookmark.folderId);
    if (bucket) bucket.push(bookmark);
    else map.set(bookmark.folderId, [bookmark]);
  }
  return map;
}

export function collectDescendantFolderIds(
  rootFolderId: string,
  childrenByParent: ReadonlyMap<string | null, readonly BookmarkFolder[]>,
): Set<string> {
  const ids = new Set<string>([rootFolderId]);
  const stack = [rootFolderId];
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    const children = childrenByParent.get(currentId);
    if (!children) continue;
    for (const child of children) {
      if (ids.has(child.id)) continue;
      ids.add(child.id);
      stack.push(child.id);
    }
  }
  return ids;
}

export function computeFolderBookmarkCounts<T>(
  folders: readonly BookmarkFolder[],
  childrenByParent: ReadonlyMap<string | null, readonly BookmarkFolder[]>,
  bookmarksByFolder: ReadonlyMap<string | null, readonly T[]>,
): Map<string, number> {
  const counts = new Map<string, number>();
  const visited = new Set<string>();
  const order: string[] = [];

  const collectTree = (roots: readonly BookmarkFolder[], blocked?: ReadonlySet<string>) => {
    const stack: BookmarkFolder[] = [];
    for (const root of roots) {
      if (visited.has(root.id) || blocked?.has(root.id)) continue;
      visited.add(root.id);
      stack.push(root);
    }
    while (stack.length > 0) {
      const current = stack.pop()!;
      order.push(current.id);
      const children = childrenByParent.get(current.id);
      if (!children) continue;
      for (const child of children) {
        if (visited.has(child.id) || blocked?.has(child.id)) continue;
        visited.add(child.id);
        stack.push(child);
      }
    }
  };

  const accumulateOrder = (startIndex: number) => {
    for (let index = order.length - 1; index >= startIndex; index -= 1) {
      const id = order[index];
      let total = bookmarksByFolder.get(id)?.length ?? 0;
      const children = childrenByParent.get(id);
      if (children) {
        for (const child of children) total += counts.get(child.id) ?? 0;
      }
      counts.set(id, total);
    }
  };

  collectTree(childrenByParent.get(null) ?? []);
  accumulateOrder(0);

  if (counts.size < folders.length) {
    const byId = new Map<string, BookmarkFolder>();
    for (const folder of folders) byId.set(folder.id, folder);

    for (const folder of folders) {
      if (counts.has(folder.id)) continue;
      const path: string[] = [];
      const indexById = new Map<string, number>();
      let cursor: BookmarkFolder | undefined = folder;
      while (cursor && !indexById.has(cursor.id) && !counts.has(cursor.id)) {
        indexById.set(cursor.id, path.length);
        path.push(cursor.id);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      }
      if (!cursor || !indexById.has(cursor.id)) {
        const start = order.length;
        collectTree([folder]);
        accumulateOrder(start);
        continue;
      }
      const cycleStart = indexById.get(cursor.id)!;
      const cycleIds = path.slice(cycleStart);
      const cycleSet = new Set(cycleIds);
      for (const id of cycleIds) visited.add(id);

      const nonCycleRoots: BookmarkFolder[] = [];
      for (const id of cycleIds) {
        for (const child of childrenByParent.get(id) ?? []) {
          if (!cycleSet.has(child.id)) nonCycleRoots.push(child);
        }
      }
      const start = order.length;
      collectTree(nonCycleRoots, cycleSet);
      accumulateOrder(start);

      let cycleTotal = 0;
      for (const id of cycleIds) {
        cycleTotal += bookmarksByFolder.get(id)?.length ?? 0;
        for (const child of childrenByParent.get(id) ?? []) {
          if (!cycleSet.has(child.id)) cycleTotal += counts.get(child.id) ?? 0;
        }
      }
      for (const id of cycleIds) counts.set(id, cycleTotal);
    }
  }

  return counts;
}
