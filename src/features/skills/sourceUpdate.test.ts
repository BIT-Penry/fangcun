import { describe, expect, it } from "vitest";
import { buildSourceUpdate, hasSkillSource, matchSourceSkill, skillSourceUrl } from "./sourceUpdate";
import type { Skill, SkillInput } from "./types";

const current: Skill = {
  id: "one", name: "我的绘图", content: "---\nname: figure\n---\n本地修改", description: "我的简介",
  notes: "个人备注", sourceName: "old.zip", packageType: "markdown", packageData: null,
  coverDataUrl: "data:manual", isFavorite: true, tags: ["科研"], compatibility: ["Codex"], resources: [],
  createdAt: "old", updatedAt: "now",
};
const incoming: SkillInput = { ...current, name: "figure", content: "# 新版本", description: "来源简介", coverDataUrl: "data:source", packageType: "zip", packageData: new Uint8Array([80, 75]), resources: [{ path: "assets/cover.png", kind: "asset", size: 3 }] };

describe("source updates", () => {
  it.each([
    ["https://github.com/acme/skills.git", "https://github.com/acme/skills"],
    ["https://github.com/acme/skills/blob/main/figure/SKILL.md", "https://github.com/acme/skills/tree/main/figure"],
    ["https://raw.githubusercontent.com/acme/skills/main/SKILL.md", "https://github.com/acme/skills/tree/main"],
  ])("downloads the package for %s", (source, expected) => expect(skillSourceUrl(source)).toBe(expected));
  it.each(["old.zip", "https://example.com/acme/skills", "http://github.com/acme/skills", "https://name:secret@github.com/acme/skills", "https://github.com/acme/skills/issues", "https://github.com/acme/skills/blob/main/README.md"])("rejects unsupported source %s", (source) => expect(hasSkillSource(source)).toBe(false));
  it("matches renamed local skills through frontmatter and leaves ambiguous matches unselected", () => {
    expect(matchSourceSkill(current, [incoming])).toBe(0);
    expect(matchSourceSkill(current, [incoming, incoming])).toBe(-1);
    expect(matchSourceSkill(current, [{ ...incoming, name: "other" }])).toBe(-1);
  });
  it("keeps local text and manual cover by default, while refreshing the resource package", () => {
    const update = buildSourceUpdate(current, incoming, "https://github.com/acme/skills", false, false);
    expect(update).toMatchObject({ id: "one", expectedUpdatedAt: "now", content: current.content, description: current.description, coverDataUrl: current.coverDataUrl, resources: incoming.resources, packageData: incoming.packageData });
    expect(update).not.toHaveProperty("tags");
    expect(update).not.toHaveProperty("notes");
    expect(update).not.toHaveProperty("isFavorite");
    expect(update).not.toHaveProperty("name");
  });
  it("only replaces text and existing cover when chosen, and fills a missing cover", () => {
    expect(buildSourceUpdate(current, incoming, "source", true, true)).toMatchObject({ content: incoming.content, description: incoming.description, coverDataUrl: incoming.coverDataUrl });
    expect(buildSourceUpdate({ ...current, coverDataUrl: null }, incoming, "source", false, false).coverDataUrl).toBe(incoming.coverDataUrl);
  });
});
