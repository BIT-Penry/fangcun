import { describe, expect, it, vi } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import type { DatabasePort } from "../../shared/db/types";
import { SkillsRepository } from "./SkillsRepository";
import { buildSkillCollectionExport, buildSkillExport } from "./export";

const input = {
  name: " 论文精读 ", description: "读懂方法", content: "# Instructions", notes: "",
  sourceName: "paper.zip", packageType: "zip" as const, packageData: new Uint8Array([1, 2]),
  coverDataUrl: null, isFavorite: true, tags: ["研究", "研究"], compatibility: ["Codex"],
  resources: [{ path: "scripts/run.py", kind: "script" as const, size: 12 }],
};

describe("SkillsRepository", () => {
  const files = {
    "motion-trail-video/SKILL.md": strToU8("# Instructions"),
    "motion-trail-video/agents/openai.yaml": strToU8("interface: {}"),
    "motion-trail-video/references/config.md": strToU8("# Config"),
    "motion-trail-video/scripts/trail.py": strToU8("# stored only"),
    "motion-trail-video/scripts/test_trail.py": strToU8("# tests"),
    "motion-trail-video/assets/example.bin": new Uint8Array([0, 128, 255]),
  };
  const archive = zipSync(files);
  function expectCompleteArchive(data: Uint8Array) {
    const exported = unzipSync(data);
    expect(Object.keys(exported).sort()).toEqual(Object.keys(files).sort());
    for (const [path, bytes] of Object.entries(files)) {
      expect(Array.from(exported[path])).toEqual(Array.from(bytes));
    }
  }
  function databaseRow(packageData: unknown) {
    return {
      id: "skill-1", name: "motion-trail-video", description: "Test", content: "# Instructions", notes: "",
      source_name: "motion-trail-video.zip", package_type: "zip", package_data: packageData,
      cover_data_url: null, is_favorite: 0, compatibility_json: "[]", resources_json: "[]",
      created_at: "2026-09-23", updated_at: "2026-09-23",
    };
  }

  it.each([
    ["legacy JSON text", JSON.stringify(Array.from(archive))],
    ["SQL byte array", Array.from(archive)],
    ["typed bytes", archive],
  ])("preserves all package files after loading %s", async (_, packageData) => {
    const db = { select: vi.fn().mockResolvedValueOnce([databaseRow(packageData)]).mockResolvedValueOnce([]), execute: vi.fn() } as unknown as DatabasePort;
    const loaded = await new SkillsRepository(db).getSkill("skill-1");
    expect(loaded?.packageData).toBeInstanceOf(Uint8Array);
    expectCompleteArchive(buildSkillExport(loaded!).data);
  });

  it("preserves legacy package files when exporting a collection", async () => {
    const db = { select: vi.fn().mockResolvedValueOnce([databaseRow(JSON.stringify(Array.from(archive)))]).mockResolvedValueOnce([]), execute: vi.fn() } as unknown as DatabasePort;
    const loaded = await new SkillsRepository(db).listSkills({ includePackageData: true });
    expectCompleteArchive(buildSkillCollectionExport("Test", loaded).data);
  });

  it.each(["not JSON", "{}", "[256]", "[-1]", "[1.5]", '["80"]'])("rejects invalid stored package bytes: %s", async (packageData) => {
    const db = { select: vi.fn().mockResolvedValueOnce([databaseRow(packageData)]).mockResolvedValueOnce([]), execute: vi.fn() } as unknown as DatabasePort;
    await expect(new SkillsRepository(db).getSkill("skill-1")).rejects.toThrow("技能包数据格式无效");
  });

  it("loads skills with parsed metadata and independent tags", async () => {
    const db = {
      select: vi.fn()
        .mockResolvedValueOnce([{
          id: "skill-1", name: "论文精读", description: "读懂方法", content: "# Instructions", notes: "",
          source_name: "paper.zip", package_type: "zip", package_data: new Uint8Array([1]), cover_data_url: null,
          is_favorite: 1, compatibility_json: '["Codex"]', resources_json: '[{"path":"scripts/run.py","kind":"script","size":12}]',
          created_at: "2026-08-24T00:00:00.000Z", updated_at: "2026-08-24T00:00:00.000Z",
        }])
        .mockResolvedValueOnce([{ skill_id: "skill-1", name: "研究" }]),
      execute: vi.fn(),
    } as unknown as DatabasePort;
    await expect(new SkillsRepository(db).listSkills()).resolves.toEqual([
      expect.objectContaining({ id: "skill-1", isFavorite: true, tags: ["研究"], compatibility: ["Codex"] }),
    ]);
    expect(db.select).toHaveBeenNthCalledWith(1, expect.stringContaining("NULL AS package_data"));
  });

  it("creates a skill and deduplicates tags", async () => {
    const db = { select: vi.fn(), execute: vi.fn(), writeRecord: vi.fn() };
    const ids = ["skill-1", "tag-proposal"];
    const repository = new SkillsRepository(
      db,
      () => ids.shift() ?? "extra-id",
      () => "2026-08-24T00:00:00.000Z",
    );
    await expect(repository.createSkill(input)).resolves.toBe("skill-1");
    expect(db.writeRecord).toHaveBeenCalledExactlyOnceWith({
      id: "skill-1", mode: "create", timestamp: "2026-08-24T00:00:00.000Z",
      tags: [{ name: "研究", id: "tag-proposal" }],
      data: {
        kind: "skill", name: "论文精读", description: "读懂方法", content: "# Instructions", notes: "",
        sourceName: "paper.zip", packageType: "zip", packageData: new Uint8Array([1, 2]),
        coverDataUrl: null, isFavorite: true, compatibility: ["Codex"], resources: input.resources,
      },
    });
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("preserves the entire skill package while editing personal metadata", async () => {
    const db = { select: vi.fn(), execute: vi.fn(), writeRecord: vi.fn() };
    await new SkillsRepository(db).updateSkill("existing", {
      ...input, notes: " 备注 ", packageData: archive, compatibility: ["Codex", "codex", " "],
    });
    expect(db.writeRecord).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: "existing", mode: "update",
      data: expect.objectContaining({ notes: "备注", compatibility: ["codex"], packageData: archive }),
    }));
    expectCompleteArchive(db.writeRecord.mock.calls[0][0].data.packageData);
  });

  it("rejects an empty SKILL.md", async () => {
    const db = { select: vi.fn(), execute: vi.fn() } as unknown as DatabasePort;
    await expect(new SkillsRepository(db).createSkill({ ...input, content: " " })).rejects.toThrow("SKILL.md 内容不能为空");
    expect(db.execute).not.toHaveBeenCalled();
  });
  it("updates a collection in one statement without rewriting personal metadata", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 2 });
    const repository = new SkillsRepository({ execute, select: vi.fn() }, undefined, () => "later");
    const update = { id: "one", expectedUpdatedAt: "before", content: "# New", description: "New description", sourceName: "https://github.com/acme/skills", packageType: "zip" as const, packageData: archive, coverDataUrl: null, resources: [] };
    await repository.updateSkillsFromSource([update, { ...update, id: "two" }]);
    expect(execute).toHaveBeenCalledOnce();
    const [query, values] = execute.mock.calls[0];
    expect(query).toContain("WITH incoming");
    expect(query).toContain("s.updated_at=c.expected_updated_at");
    expect(query).not.toContain("skill_tag_links");
    expect(query).not.toContain("is_favorite=");
    expect(query).not.toContain("notes=");
    expect(values).toContain("later");
  });

  it("rejects stale previews and invalid batches", async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 0 });
    const repository = new SkillsRepository({ execute, select: vi.fn() });
    const update = { ...input, id: "one", expectedUpdatedAt: "before" };
    await expect(repository.updateSkillsFromSource([update])).rejects.toThrow("已被修改或删除");
    execute.mockClear();
    await expect(repository.updateSkillsFromSource([update, update])).rejects.toThrow("更新内容无效");
    expect(execute).not.toHaveBeenCalled();
  });

});
