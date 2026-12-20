import { writeRecord } from "../../shared/db/database";
import type { DatabasePort } from "../../shared/db/types";
import type { Prompt, PromptInput, PromptsStore } from "./types";
import { likePattern } from "../../shared/db/search";

interface PromptRow {
  id: string;
  title: string;
  content: string;
  notes: string;
  is_favorite: number;
  created_at: string;
  updated_at: string;
}

interface TagRow {
  prompt_id: string;
  name: string;
}

interface PromptSearchRow extends PromptRow {
  tag_names: string | null;
}

export class PromptsRepository implements PromptsStore {
  constructor(
    private readonly db: DatabasePort,
    private readonly createId: () => string = () => crypto.randomUUID(),
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async listPrompts(): Promise<Prompt[]> {
    const rows = await this.db.select<PromptRow>(
      `SELECT id, title, content, notes, is_favorite, created_at, updated_at
       FROM prompts
       ORDER BY is_favorite DESC, updated_at DESC`,
    );
    const tagRows = await this.db.select<TagRow>(
      `SELECT l.prompt_id, t.name
       FROM prompt_tag_links l
       JOIN prompt_tags t ON t.id = l.tag_id
       ORDER BY t.name COLLATE NOCASE`,
    );
    const tagsByPrompt = new Map<string, string[]>();
    for (const tag of tagRows) {
      const names = tagsByPrompt.get(tag.prompt_id) ?? [];
      names.push(tag.name);
      tagsByPrompt.set(tag.prompt_id, names);
    }
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      content: row.content,
      notes: row.notes,
      isFavorite: Boolean(row.is_favorite),
      tags: tagsByPrompt.get(row.id) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async createPrompt(input: PromptInput): Promise<string> {
    return this.savePrompt(input);
  }

  async updatePrompt(id: string, input: PromptInput): Promise<void> {
    await this.savePrompt(input, id);
  }

  private async savePrompt(input: PromptInput, id?: string): Promise<string> {
    if (!input.content.trim()) throw new Error("提示词正文不能为空");
    return writeRecord(this.db, this.createId, {
      id, timestamp: this.now(), tags: input.tags,
      data: { kind: "prompt", title: input.title.trim(), content: input.content, notes: input.notes, isFavorite: input.isFavorite },
    });
  }

  async searchPrompts(query: string, limit = 5): Promise<Prompt[]> {
    const pattern = likePattern(query.trim());
    const rows = await this.db.select<PromptSearchRow>(
      `SELECT p.id, p.title, p.content, p.notes, p.is_favorite, p.created_at, p.updated_at,
              GROUP_CONCAT(t.name, CHAR(31)) AS tag_names
       FROM prompts p
       LEFT JOIN prompt_tag_links l ON l.prompt_id = p.id
       LEFT JOIN prompt_tags t ON t.id = l.tag_id
       WHERE p.title LIKE $1 ESCAPE '\\' OR p.content LIKE $1 ESCAPE '\\'
          OR p.notes LIKE $1 ESCAPE '\\' OR t.name LIKE $1 ESCAPE '\\'
       GROUP BY p.id
       ORDER BY p.is_favorite DESC, p.updated_at DESC
       LIMIT $2`,
      [pattern, limit],
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      content: row.content,
      notes: row.notes,
      isFavorite: Boolean(row.is_favorite),
      tags: row.tag_names?.split(String.fromCharCode(31)).filter(Boolean) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async deletePrompt(id: string): Promise<void> {
    await this.db.execute("DELETE FROM prompts WHERE id = $1", [id]);
  }
}
