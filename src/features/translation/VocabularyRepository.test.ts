import { describe, expect, it, vi } from "vitest";
import { VocabularyRepository, wordKey } from "./VocabularyRepository";

describe("VocabularyRepository", () => {
  it("renames a custom book without changing its identity and rejects duplicate names", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repo = new VocabularyRepository({ execute, select: vi.fn().mockResolvedValue([{ id: "research", name: "科研" }, { id: "other", name: "阅读" }]) });
    await expect(repo.renameBook("default", "改名")).rejects.toThrow();
    await expect(repo.renameBook("research", "阅读")).rejects.toThrow("同名");
    await expect(repo.renameBook("research", " ")).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
    await repo.renameBook("research", " 论文词汇 ");
    expect(execute).toHaveBeenCalledWith("UPDATE vocabulary_books SET name=$1 WHERE id=$2", ["论文词汇", "research"]);
  });
  it("deletes only the selected custom book and protects the default book", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repo = new VocabularyRepository({ execute, select: vi.fn() });
    await expect(repo.removeBook("default")).rejects.toThrow("不能删除");
    expect(execute).not.toHaveBeenCalled();
    await repo.removeBook("research");
    expect(execute).toHaveBeenCalledWith("DELETE FROM vocabulary_books WHERE id=$1", ["research"]);
  });
  it("normalizes case, width and whitespace for duplicate detection", () => {
    expect(wordKey("  Ｐolicy  ")).toBe("policy");
    expect(wordKey("world   model")).toBe("world model");
  });
  it("preserves existing entries on duplicate collection", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 0 });
    const repo = new VocabularyRepository({ execute, select: vi.fn() });
    await expect(repo.add("Policy", "策略", "original")).resolves.toBe(false);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("ON CONFLICT(term_key) DO NOTHING"), ["policy", "Policy", "策略", "original", expect.any(String), "default"]);
    await expect(repo.add(" ", "释义", "")).rejects.toThrow("不能为空");
  });
  it("binds edits and deletion keys instead of interpolating input", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repo = new VocabularyRepository({ execute, select: vi.fn() });
    const key = "word' OR 1=1";
    await repo.remove(key);
    expect(execute).toHaveBeenCalledWith("DELETE FROM vocabulary WHERE term_key=$1", [key]);
    await repo.save({ term_key: key, term: "word", definition: "释义", context: "原句", notes: "笔记", mastered: 1, updated_at: "old" });
    expect(execute).toHaveBeenLastCalledWith(expect.stringContaining("WHERE term_key=$6 AND updated_at=$8"), ["释义", "原句", "笔记", 1, expect.any(String), key, "default", "old"]);
  });
  it("creates named books, rejects invalid names and saves the selected destination", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const select = vi.fn().mockResolvedValue([{ id: "default", name: "默认单词本" }]);
    const repo = new VocabularyRepository({ execute, select });
    await expect(repo.createBook(" ")).rejects.toThrow();
    await expect(repo.createBook("默认单词本")).rejects.toThrow("同名");
    const id = await repo.createBook(" 科研 ");
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO vocabulary_books"), [id, "科研"]);
    await repo.add("UAV", "无人机", "", id);
    expect(execute).toHaveBeenLastCalledWith(expect.stringContaining("INSERT INTO vocabulary("), expect.arrayContaining([id]));
  });
  it("upserts updated definition/context and moves words across books", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repo = new VocabularyRepository({ execute, select: vi.fn() });
    await repo.upsert("Policy", "新释义", "New sentence.", "research");
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT(term_key) DO UPDATE"),
      ["policy", "Policy", "新释义", "New sentence.", expect.any(String), "research"],
    );
    await repo.moveBook("policy", "default");
    expect(execute).toHaveBeenLastCalledWith(
      "UPDATE vocabulary SET book_id=$1, updated_at=$2 WHERE term_key=$3",
      ["default", expect.any(String), "policy"],
    );
  });

  it("updates only the compared definition and refuses to recreate a changed or missing entry", async () => {
    const execute = vi.fn().mockResolvedValueOnce({ rowsAffected: 1 }).mockResolvedValueOnce({ rowsAffected: 0 });
    const entry = { term_key: "path", term: "Path", definition: "路径", context: "This path.", notes: "重点", book_id: "study", mastered: 1, updated_at: "old" };
    const repo = new VocabularyRepository({ execute, select: vi.fn().mockResolvedValue([{ ...entry, definition: "其他修改" }]) });
    await repo.updateDefinition(entry, "路线");
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      "UPDATE vocabulary SET definition=$1, updated_at=$2 WHERE term_key=$3 AND definition=$4",
      ["路线", expect.any(String), "path", "路径"],
    );
    await expect(repo.updateDefinition(entry, "通路")).rejects.toThrow("词条已更改，请核对最新内容后再操作。");
    await expect(repo.updateDefinition(entry, " ")).rejects.toThrow("释义不能为空");
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("limits quick-note autosave to the notes column and update time", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const repo = new VocabularyRepository({ execute, select: vi.fn() });
    await repo.updateNotes("path", "规划章节");
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      "UPDATE vocabulary SET notes=$1, updated_at=$2 WHERE term_key=$3",
      ["规划章节", expect.any(String), "path"],
    );
  });
});
