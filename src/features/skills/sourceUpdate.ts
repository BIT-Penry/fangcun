import { parseSkillFrontmatter } from "./import";
import type { Skill, SkillInput, SkillSourceUpdate } from "./types";

// Download the containing package even for old links that point only to SKILL.md.
export function skillSourceUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请输入完整的 GitHub 来源链接"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new Error("来源需要是不含账号信息的 GitHub HTTPS 链接");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.hostname === "raw.githubusercontent.com" && parts.length >= 4 && /SKILL\.md$/i.test(parts[parts.length - 1])) {
    parts.splice(2, 0, "blob");
    url.hostname = "github.com";
  }
  if (url.hostname !== "github.com" || parts.length < 2) throw new Error("目前只支持 GitHub 来源");
  parts[1] = parts[1].replace(/\.git$/i, "");
  if (parts[2] === "blob" && parts.length >= 5 && /^SKILL\.md$/i.test(parts[parts.length - 1])) {
    parts[2] = "tree";
    parts.pop();
  }
  if (parts.length !== 2 && !(parts[2] === "tree" && parts.length >= 4)) {
    throw new Error("请使用仓库、目录或 SKILL.md 链接");
  }
  url.pathname = parts.join("/");
  url.search = ""; url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function hasSkillSource(value: string): boolean {
  try { skillSourceUrl(value); return true; } catch { return false; }
}

export function matchSourceSkill(current: Skill, incoming: SkillInput[]): number {
  const originalName = parseSkillFrontmatter(current.content).name || current.name;
  const matches = incoming.flatMap((item, index) => item.name === originalName ? [index] : []);
  return matches.length === 1 ? matches[0] : -1;
}

export function buildSourceUpdate(current: Skill, incoming: SkillInput, sourceName: string, replaceContent: boolean, replaceCover: boolean): SkillSourceUpdate {
  return {
    id: current.id, expectedUpdatedAt: current.updatedAt,
    content: replaceContent ? incoming.content : current.content,
    description: replaceContent ? incoming.description : current.description,
    sourceName, packageType: incoming.packageType, packageData: incoming.packageData,
    coverDataUrl: replaceCover || !current.coverDataUrl ? incoming.coverDataUrl : current.coverDataUrl,
    resources: incoming.resources,
  };
}
