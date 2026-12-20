import { describe, expect, it, vi } from "vitest";
import type { DatabasePort } from "../../shared/db/types";
import { PromptsRepository } from "./PromptsRepository";

describe("PromptsRepository", () => {
  it("loads prompts with independent tags", async () => {
    const select = vi.fn()
      .mockResolvedValueOnce([{
        id: "prompt-1",
        title: "论文摘要",
        content: "Summarize the paper.",
        notes: "用于精读",
        is_favorite: 1,
        created_at: "2026-08-21T00:00:00.000Z",
        updated_at: "2026-08-21T00:00:00.000Z",
      }])
      .mockResolvedValueOnce([{ prompt_id: "prompt-1", name: "研究" }]);
    const db = { select, execute: vi.fn() } as unknown as DatabasePort;

    await expect(new PromptsRepository(db).listPrompts()).resolves.toEqual([expect.objectContaining({
      id: "prompt-1",
      isFavorite: true,
      tags: ["研究"],
    })]);
  });

  it("creates a prompt and removes duplicate tags", async () => {
    const db = { select: vi.fn(), execute: vi.fn(), writeRecord: vi.fn() };
    const ids = ["prompt-1", "tag-proposal"];
    const repository = new PromptsRepository(
      db,
      () => ids.shift() ?? "extra-id",
      () => "2026-08-21T00:00:00.000Z",
    );

    await expect(repository.createPrompt({
      title: " 摘要 ",
      content: "Keep\nline breaks",
      notes: "note",
      isFavorite: true,
      tags: ["研究", "研究", ""],
    })).resolves.toBe("prompt-1");
    expect(db.writeRecord).toHaveBeenCalledExactlyOnceWith({
      id: "prompt-1", mode: "create", timestamp: "2026-08-21T00:00:00.000Z",
      tags: [{ name: "研究", id: "tag-proposal" }],
      data: { kind: "prompt", title: "摘要", content: "Keep\nline breaks", notes: "note", isFavorite: true },
    });
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("does not retry a rejected edit as an insert", async () => {
    const db = { select: vi.fn(), execute: vi.fn(), writeRecord: vi.fn().mockRejectedValueOnce("要编辑的提示词不存在") };
    const repository = new PromptsRepository(db);
    await expect(repository.updatePrompt("existing", {
      title: "标题", content: "原文", notes: "", isFavorite: false, tags: [],
    })).rejects.toThrow("要编辑的提示词不存在");
    expect(db.writeRecord).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: "existing", mode: "update", tags: [],
    }));
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("rejects blank content", async () => {
    const db = { select: vi.fn(), execute: vi.fn() } as unknown as DatabasePort;
    const repository = new PromptsRepository(db);
    await expect(repository.createPrompt({
      title: "空内容", content: "  ", notes: "", isFavorite: false, tags: [],
    })).rejects.toThrow("提示词正文不能为空");
    expect(db.execute).not.toHaveBeenCalled();
  });
});
