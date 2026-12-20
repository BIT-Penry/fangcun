import { describe, expect, it } from "vitest";
import {
  buildBookmarkFolderOptions,
  collectDescendantFolderIds,
  computeFolderBookmarkCounts,
  folderPathById,
  groupBookmarksByFolder,
  groupFoldersByParent,
} from "./folders";
import type { BookmarkFolder } from "./types";

describe("bookmark folder helpers", () => {
  it("builds readable paths for nested folders", () => {
    expect(buildBookmarkFolderOptions([
      { id: "research", name: "研究", parentId: null },
      { id: "papers", name: "论文", parentId: "research" },
      { id: "uav", name: "UAV", parentId: "papers" },
    ])).toEqual([
      { id: "research", path: "研究", depth: 0 },
      { id: "papers", path: "研究 / 论文", depth: 1 },
      { id: "uav", path: "研究 / 论文 / UAV", depth: 2 },
    ]);
  });

  it("groups 5,000 unfiled and multi-folder bookmarks while preserving deterministic input order", () => {
    const unfiled = Array.from({ length: 5000 }, (_, index) => ({
      id: `unfiled-${index}`,
      folderId: null as string | null,
    }));
    const unfiledGroups = groupBookmarksByFolder(unfiled);
    expect(unfiledGroups.size).toBe(1);
    const unfiledBucket = unfiledGroups.get(null);
    expect(unfiledBucket).toHaveLength(5000);
    expect(unfiledBucket?.[0].id).toBe("unfiled-0");
    expect(unfiledBucket?.[2500].id).toBe("unfiled-2500");
    expect(unfiledBucket?.[4999].id).toBe("unfiled-4999");
    expect(unfiledBucket?.every((item, index) => item.id === `unfiled-${index}`)).toBe(true);

    const mixed = Array.from({ length: 5000 }, (_, index) => ({
      id: `mixed-${index}`,
      folderId: index % 25 === 0 ? null : `folder-${index % 20}`,
    }));
    const mixedGroups = groupBookmarksByFolder(mixed);
    let total = 0;
    for (const [folderId, bucket] of mixedGroups) {
      total += bucket.length;
      const expected = mixed.filter((item) => item.folderId === folderId);
      expect(bucket).toEqual(expected);
    }
    expect(total).toBe(5000);
  });

  it("resolves deep hierarchies, orphan parents, descendants, and recursive counts without recursion overflow", () => {
    const folders: BookmarkFolder[] = [];
    for (let depth = 0; depth < 200; depth += 1) {
      folders.push({
        id: `chain-${depth}`,
        name: `L${depth}`,
        parentId: depth === 0 ? null : `chain-${depth - 1}`,
      });
    }
    folders.push({ id: "orphan", name: "孤立目录", parentId: "missing-parent" });

    const childrenByParent = groupFoldersByParent(folders);
    expect(childrenByParent.get(null)?.map((folder) => folder.id)).toEqual(["chain-0", "orphan"]);

    const paths = folderPathById(folders);
    const options = buildBookmarkFolderOptions(folders);
    expect(paths.size).toBe(folders.length);
    for (const option of options) {
      expect(paths.get(option.id)).toBe(option.path);
    }
    expect(paths.get("chain-199")).toContain("L0 / L1 / ");
    expect(paths.get("orphan")).toBe("孤立目录");

    const descendants = collectDescendantFolderIds("chain-0", childrenByParent);
    expect(descendants.size).toBe(200);
    expect(descendants.has("chain-199")).toBe(true);
    expect(descendants.has("orphan")).toBe(false);

    const bookmarks = [
      { id: "b-0", folderId: "chain-0" },
      { id: "b-100", folderId: "chain-100" },
      { id: "b-199a", folderId: "chain-199" },
      { id: "b-199b", folderId: "chain-199" },
      { id: "b-orphan", folderId: "orphan" },
      { id: "b-unfiled", folderId: null },
    ];
    const counts = computeFolderBookmarkCounts(folders, childrenByParent, groupBookmarksByFolder(bookmarks));
    expect(counts.get("chain-0")).toBe(4);
    expect(counts.get("chain-100")).toBe(3);
    expect(counts.get("chain-199")).toBe(2);
    expect(counts.get("orphan")).toBe(1);
  });

  it("handles cyclic folder references safely in path resolution, descendants, and recursive counts", () => {
    const cyclicFolders: BookmarkFolder[] = [
      { id: "a", name: "A", parentId: "b" },
      { id: "b", name: "B", parentId: "a" },
      { id: "leaf", name: "Leaf", parentId: "b" },
      { id: "self", name: "Self", parentId: "self" },
    ];
    const childrenByParent = groupFoldersByParent(cyclicFolders);
    const paths = folderPathById(cyclicFolders);
    expect(paths.get("a")).toBe("B / A");
    expect(paths.get("b")).toBe("B");
    expect(paths.get("leaf")).toBe("B / Leaf");
    expect(paths.get("self")).toBe("Self");

    expect(collectDescendantFolderIds("a", childrenByParent)).toEqual(new Set(["a", "b", "leaf"]));
    expect(collectDescendantFolderIds("self", childrenByParent)).toEqual(new Set(["self"]));

    const bookmarks = [
      { id: "1", folderId: "a" },
      { id: "2", folderId: "b" },
      { id: "3", folderId: "b" },
      { id: "4", folderId: "leaf" },
      { id: "5", folderId: "self" },
    ];
    const counts = computeFolderBookmarkCounts(cyclicFolders, childrenByParent, groupBookmarksByFolder(bookmarks));
    expect(counts.get("a")).toBe(4);
    expect(counts.get("b")).toBe(4);
    expect(counts.get("leaf")).toBe(1);
    expect(counts.get("self")).toBe(1);
  });
});
