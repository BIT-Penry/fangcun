import type { SkillInput } from "./types";

export function skillIssue(input: Pick<SkillInput, "name" | "content">) {
  if (!input.name.trim()) return { field: "name" as const, message: "Skill 名称不能为空" };
  if (!input.content.trim()) return { field: "content" as const, message: "SKILL.md 内容不能为空" };
  return null;
}
