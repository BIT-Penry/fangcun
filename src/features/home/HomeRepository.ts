import type { DatabasePort } from "../../shared/db/types";

export interface RecentItem {
  id: string;
  kind: "bookmark" | "prompt" | "skill";
  title: string;
  detail: string;
  action: string;
  faviconUrl?: string | null;
  updatedAt: string;
}

export interface HomeStore {
  recent(): Promise<RecentItem[]>;
  counts(): Promise<{ unfiled: number; untagged: number }>;
  pinned(): Promise<{ id: string; title: string; url: string; faviconUrl: string | null }[]>;
  savedUrls(urls: string[]): Promise<string[]>;
}

export class HomeRepository implements HomeStore {
  constructor(private readonly db: DatabasePort) {}

  recent() {
    // Keep the large prompt bodies and skill packages out of the result until the top six are known.
    return this.db.select<RecentItem>(
      `WITH recent AS (
         SELECT id, 'bookmark' AS kind, updated_at FROM bookmarks
         UNION ALL SELECT id, 'prompt', updated_at FROM prompts
         UNION ALL SELECT id, 'skill', updated_at FROM skills
         ORDER BY updated_at DESC, id LIMIT 6
       )
       SELECT r.id, r.kind, r.updated_at AS updatedAt, b.favicon_url AS faviconUrl,
         COALESCE(b.title, NULLIF(p.title, ''), s.name, '未命名提示词') AS title,
         CASE r.kind
           WHEN 'bookmark' THEN COALESCE(f.name, '未归档')
           WHEN 'prompt' THEN COALESCE((SELECT GROUP_CONCAT(t.name, ' · ') FROM prompt_tag_links l
             JOIN prompt_tags t ON l.tag_id = t.id WHERE l.prompt_id = p.id), '提示词')
           ELSE '技能库'
         END AS detail,
         COALESCE(b.url, p.content, '') AS action
       FROM recent r
       LEFT JOIN bookmarks b ON r.kind = 'bookmark' AND b.id = r.id
       LEFT JOIN bookmark_folders f ON b.folder_id = f.id
       LEFT JOIN prompts p ON r.kind = 'prompt' AND p.id = r.id
       LEFT JOIN skills s ON r.kind = 'skill' AND s.id = r.id
       ORDER BY r.updated_at DESC, r.id`,
    );
  }

  async counts() {
    const [counts] = await this.db.select<{ unfiled: number; untagged: number }>(
      `SELECT (SELECT COUNT(*) FROM bookmarks WHERE folder_id IS NULL) AS unfiled,
        (SELECT COUNT(*) FROM prompts p WHERE NOT EXISTS
          (SELECT 1 FROM prompt_tag_links l WHERE l.prompt_id = p.id)) AS untagged`,
    );
    return counts;
  }

  pinned() {
    return this.db.select<{ id: string; title: string; url: string; faviconUrl: string | null }>(
      `SELECT id, title, url, favicon_url AS faviconUrl FROM bookmarks
       WHERE pinned_at IS NOT NULL ORDER BY pinned_at LIMIT 8`,
    );
  }

  async savedUrls(urls: string[]) {
    if (!urls.length) return [];
    const rows = await this.db.select<{ normalized_url: string }>(
      `SELECT normalized_url FROM bookmarks WHERE normalized_url IN (${urls.map((_, i) => "$" + (i + 1)).join(",")})`,
      urls,
    );
    return rows.map((row) => row.normalized_url);
  }
}
