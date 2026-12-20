import { describe, expect, it } from "vitest";
import { collectionNameFromSource, groupSkillsBySource } from "./library";
import type { Skill } from "./types";

function skill(overrides: Partial<Skill>): Skill {
  return {
    id: overrides.name ?? "skill",
    name: "paper-reader",
    description: "Read papers",
    content: "---\nname: paper-reader\ndescription: Read papers\n---\n",
    notes: "",
    sourceName: "SKILL.md",
    packageType: "markdown",
    packageData: null,
    coverDataUrl: null,
    isFavorite: false,
    tags: [],
    compatibility: [],
    resources: [],
    createdAt: "2026-08-24T00:00:00.000Z",
    updatedAt: "2026-08-24T00:00:00.000Z",
    ...overrides,
  };
}

describe("skill collections", () => {
  it("groups multiple skills imported from the same link", () => {
    const sourceName = "https://github.com/Yuan1z0825/nature-skills";
    const result = groupSkillsBySource([
      skill({ id: "one", name: "nature-reader", sourceName, tags: ["文献阅读", "论文翻译"] }),
      skill({ id: "two", name: "nature-writing", sourceName, tags: ["论文写作", "文献阅读"] }),
      skill({ id: "three", name: "local-skill", sourceName: "SKILL.md" }),
    ]);

    expect(result.collections).toHaveLength(1);
    expect(result.collections[0].name).toBe("Nature Skills");
    expect(result.collections[0].skills).toHaveLength(2);
    expect(result.collections[0].tags).toEqual(["文献阅读", "论文翻译"]);
    expect(result.singles.map((item) => item.name)).toEqual(["local-skill"]);
  });

  it("keeps a single linked skill as an individual item", () => {
    const result = groupSkillsBySource([
      skill({ name: "one", sourceName: "https://github.com/example/one" }),
    ]);
    expect(result.collections).toHaveLength(0);
    expect(result.singles).toHaveLength(1);
  });

  it("derives readable collection names", () => {
    expect(collectionNameFromSource("https://github.com/example/ai-agent-skills")).toBe("AI Agent Skills");
  });

  it("groups a large 5,000-skill collection and standalone skills in linear time", () => {
    const sourceName = "https://github.com/acme/large-skill-pack";
    const records: Skill[] = Array.from({ length: 5_000 }, (_, index) => skill({
      id: `packed-${index}`,
      name: `packed-${index}`,
      sourceName,
      tags: index % 2 === 0 ? ["通用", "效率"] : ["通用"],
      updatedAt: index === 4_999 ? "2026-12-20T12:00:00.000Z" : "2026-08-24T00:00:00.000Z",
    }));
    for (let index = 0; index < 200; index++) {
      records.push(skill({ id: `local-${index}`, name: `local-${index}`, sourceName: "SKILL.md" }));
    }

    const result = groupSkillsBySource(records);
    expect(result.collections).toHaveLength(1);
    expect(result.collections[0].skills).toHaveLength(5_000);
    expect(result.collections[0].updatedAt).toBe("2026-12-20T12:00:00.000Z");
    expect(result.collections[0].tags).toEqual(["通用", "效率"]);
    expect(result.singles).toHaveLength(200);
  });
});
