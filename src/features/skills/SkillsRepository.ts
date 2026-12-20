import { uniqueNames, writeRecord } from "../../shared/db/database";
import { likePattern } from "../../shared/db/search";
import type { DatabasePort } from "../../shared/db/types";
import { skillIssue } from "./skillValidation";
import type { ListSkillsOptions, Skill, SkillInput, SkillSourceUpdate, SkillsStore } from "./types";

interface SkillRow {
  id: string;
  name: string;
  description: string;
  content: string;
  notes: string;
  source_name: string;
  package_type: "markdown" | "zip";
  package_data: unknown;
  cover_data_url: string | null;
  is_favorite: number;
  compatibility_json: string;
  resources_json: string;
  created_at: string;
  updated_at: string;
  tag_names?: string | null;
}

interface TagRow { skill_id: string; name: string }

function parseJsonArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch { return []; }
}

function readPackageData(value: unknown): Uint8Array | null {
  if (value == null) return null;
  if (value instanceof Uint8Array) return value;
  // Older SQL plugin writes stored bound byte arrays as JSON text, even in a BLOB column.
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { throw new Error("技能包数据格式无效，无法完整导出"); }
  }
  if (!Array.isArray(value) || !value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new Error("技能包数据格式无效，无法完整导出");
  }
  return Uint8Array.from(value);
}

function rowToSkill(row: SkillRow, tags: string[]): Skill {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    content: row.content,
    notes: row.notes,
    sourceName: row.source_name,
    packageType: row.package_type,
    packageData: readPackageData(row.package_data),
    coverDataUrl: row.cover_data_url,
    isFavorite: Boolean(row.is_favorite),
    tags,
    compatibility: parseJsonArray<string>(row.compatibility_json),
    resources: parseJsonArray(row.resources_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SkillsRepository implements SkillsStore {
  constructor(
    private readonly db: DatabasePort,
    private readonly createId: () => string = () => crypto.randomUUID(),
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async listSkills(options: ListSkillsOptions = {}): Promise<Skill[]> {
    const packageDataColumn = options.includePackageData ? "package_data" : "NULL AS package_data";
    const rows = await this.db.select<SkillRow>(
      `SELECT id, name, description, content, notes, source_name, package_type,
              ${packageDataColumn}, cover_data_url, is_favorite, compatibility_json,
              resources_json, created_at, updated_at
       FROM skills ORDER BY is_favorite DESC, updated_at DESC`,
    );
    const tagRows = await this.db.select<TagRow>(
      `SELECT l.skill_id, t.name FROM skill_tag_links l
       JOIN skill_tags t ON t.id = l.tag_id ORDER BY t.name COLLATE NOCASE`,
    );
    const tags = new Map<string, string[]>();
    for (const row of tagRows) {
      let list = tags.get(row.skill_id);
      if (!list) {
        list = [];
        tags.set(row.skill_id, list);
      }
      list.push(row.name);
    }
    return rows.map((row) => rowToSkill(row, tags.get(row.id) ?? []));
  }

  async getSkill(id: string): Promise<Skill | null> {
    const [row] = await this.db.select<SkillRow>(
      `SELECT id, name, description, content, notes, source_name, package_type, package_data,
              cover_data_url, is_favorite, compatibility_json, resources_json, created_at, updated_at
       FROM skills WHERE id = $1 LIMIT 1`, [id],
    );
    if (!row) return null;
    const tags = await this.db.select<{ name: string }>(
      `SELECT t.name FROM skill_tag_links l JOIN skill_tags t ON t.id = l.tag_id
       WHERE l.skill_id = $1 ORDER BY t.name COLLATE NOCASE`, [id],
    );
    return rowToSkill(row, tags.map((tag) => tag.name));
  }

  async createSkill(input: SkillInput): Promise<string> {
    return this.saveSkill(input);
  }

  async updateSkill(id: string, input: SkillInput): Promise<void> {
    await this.saveSkill(input, id);
  }

  private async saveSkill(input: SkillInput, id?: string): Promise<string> {
    const issue = skillIssue(input);
    if (issue) throw new Error(issue.message);
    return writeRecord(this.db, this.createId, {
      id, timestamp: this.now(), tags: input.tags,
      data: {
        kind: "skill", name: input.name.trim(), description: input.description.trim(), content: input.content,
        notes: input.notes.trim(), sourceName: input.sourceName, packageType: input.packageType,
        packageData: input.packageData, coverDataUrl: input.coverDataUrl, isFavorite: input.isFavorite,
        compatibility: uniqueNames(input.compatibility), resources: input.resources,
      },
    });
  }

  async updateSkillsFromSource(updates: SkillSourceUpdate[]): Promise<void> {
    if (!updates.length) return;
    if (new Set(updates.map((item) => item.id)).size !== updates.length || updates.some((item) => !item.content.trim())) {
      throw new Error("更新内容无效，请重新读取来源");
    }
    const values: unknown[] = [];
    const rows = updates.map((item) => {
      const offset = values.length;
      values.push(item.id, item.expectedUpdatedAt, item.content, item.description, item.sourceName,
        item.packageType, item.packageData, item.coverDataUrl, JSON.stringify(item.resources));
      return `(${Array.from({ length: 9 }, (_, index) => `$${offset + index + 1}`).join(",")})`;
    });
    values.push(this.now());
    // One SQL statement makes a collection update atomic. A stale preview blocks every row.
    const result = await this.db.execute(
      `WITH incoming(id, expected_updated_at, content, description, source_name, package_type, package_data, cover_data_url, resources_json)
       AS (VALUES ${rows.join(",")})
       UPDATE skills SET
         content=i.content, description=i.description, source_name=i.source_name,
         package_type=i.package_type, package_data=i.package_data, cover_data_url=i.cover_data_url,
         resources_json=i.resources_json, updated_at=$${values.length}
       FROM incoming i WHERE skills.id=i.id AND
         (SELECT COUNT(*) FROM incoming c JOIN skills s ON s.id=c.id AND s.updated_at=c.expected_updated_at)=${updates.length}`,
      values,
    );
    if (result.rowsAffected !== updates.length) throw new Error("部分 Skill 已被修改或删除，请重新读取来源后再更新");
  }

  async deleteSkill(id: string): Promise<void> {
    await this.db.execute("DELETE FROM skills WHERE id = $1", [id]);
  }

  async searchSkills(query: string, limit = 5): Promise<Skill[]> {
    const pattern = likePattern(query.trim());
    const rows = await this.db.select<SkillRow>(
      `SELECT s.id, s.name, s.description, s.content, s.notes, s.source_name, s.package_type,
              NULL AS package_data, s.cover_data_url, s.is_favorite, s.compatibility_json, s.resources_json,
              s.created_at, s.updated_at, GROUP_CONCAT(t.name, CHAR(31)) AS tag_names
       FROM skills s LEFT JOIN skill_tag_links l ON l.skill_id=s.id LEFT JOIN skill_tags t ON t.id=l.tag_id
       WHERE s.name LIKE $1 ESCAPE '\\' OR s.description LIKE $1 ESCAPE '\\'
          OR s.content LIKE $1 ESCAPE '\\' OR s.notes LIKE $1 ESCAPE '\\' OR t.name LIKE $1 ESCAPE '\\'
       GROUP BY s.id ORDER BY s.is_favorite DESC, s.updated_at DESC LIMIT $2`, [pattern, limit],
    );
    return rows.map((row) => rowToSkill(row, row.tag_names?.split(String.fromCharCode(31)).filter(Boolean) ?? []));
  }
}
