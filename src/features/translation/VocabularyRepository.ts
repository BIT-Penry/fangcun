import type { DatabasePort } from "../../shared/db/types";

export interface WordEntry {
  term_key: string;
  term: string;
  definition: string;
  context: string;
  notes: string;
  mastered: number;
  updated_at: string;
  book_id?: string;
}
export interface VocabularyBook { id: string; name: string }
export const wordKey = (term: string) => term.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const editable = ["definition", "context", "notes", "mastered", "book_id"] as const;
export const changedFields = (original: WordEntry, draft: WordEntry) =>
  editable.filter((field) => original[field] !== draft[field]);

export class WordConflict extends Error {
  constructor(readonly key: string, readonly current: WordEntry | null) {
    super(current ? "词条已更改，请核对最新内容后再操作。" : "词条已移出单词本。");
  }
}

export class VocabularyRepository {
  constructor(private readonly db: DatabasePort) {}
  books(): Promise<VocabularyBook[]> {
    return this.db.select<VocabularyBook>("SELECT id, name FROM vocabulary_books ORDER BY CASE WHEN id='default' THEN 0 ELSE 1 END, name");
  }
  async createBook(name: string): Promise<string> {
    const title = name.trim();
    if (!title || title.length > 40) throw new Error("单词本名称须为 1–40 字");
    const existing = await this.books();
    if (existing.some((book) => book.name.toLowerCase() === title.toLowerCase())) throw new Error("已存在同名单词本");
    const id = crypto.randomUUID();
    await this.db.execute("INSERT INTO vocabulary_books(id, name) VALUES ($1, $2)", [id, title]);
    return id;
  }
  list(): Promise<WordEntry[]> {
    return this.db.select<WordEntry>("SELECT * FROM vocabulary ORDER BY updated_at DESC");
  }
  async removeBook(id: string): Promise<void> {
    if (id === "default") throw new Error("默认单词本用于保留单词，不能删除");
    await this.db.execute("DELETE FROM vocabulary_books WHERE id=$1", [id]);
  }
  async renameBook(id: string, name: string): Promise<void> {
    const title = name.trim();
    if (id === "default") throw new Error("默认单词本不能重命名");
    if (!title || title.length > 40) throw new Error("单词本名称须为 1–40 字");
    const existing = await this.books();
    if (existing.some((book) => book.id !== id && book.name.toLowerCase() === title.toLowerCase())) throw new Error("已存在同名单词本");
    await this.db.execute("UPDATE vocabulary_books SET name=$1 WHERE id=$2", [title, id]);
  }
  async add(term: string, definition: string, context: string, bookId = "default"): Promise<boolean> {
    const key = wordKey(term);
    if (!key || !definition.trim()) throw new Error("单词与释义不能为空");
    const result = await this.db.execute(
      `INSERT INTO vocabulary(term_key, term, definition, context, notes, mastered, updated_at, book_id)
       VALUES ($1, $2, $3, $4, '', 0, $5, $6) ON CONFLICT(term_key) DO NOTHING`,
      [key, term.trim(), definition, context, new Date().toISOString(), bookId],
    );
    return result.rowsAffected > 0;
  }
  async upsert(term: string, definition: string, context: string, bookId = "default"): Promise<void> {
    const key = wordKey(term);
    if (!key || !definition.trim()) throw new Error("单词与释义不能为空");
    await this.db.execute(
      `INSERT INTO vocabulary(term_key, term, definition, context, notes, mastered, updated_at, book_id)
       VALUES ($1, $2, $3, $4, '', 0, $5, $6)
       ON CONFLICT(term_key) DO UPDATE SET
         term = excluded.term,
         definition = excluded.definition,
         context = CASE WHEN excluded.context <> '' THEN excluded.context ELSE vocabulary.context END,
         book_id = excluded.book_id,
         updated_at = excluded.updated_at`,
      [key, term.trim(), definition, context, new Date().toISOString(), bookId],
    );
  }
  async moveBook(termKey: string, bookId: string): Promise<void> {
    await this.writeWord(termKey,
      "UPDATE vocabulary SET book_id=$1, updated_at=$2 WHERE term_key=$3",
      [bookId, new Date().toISOString(), termKey],
    );
  }
  async updateDefinition(entry: WordEntry, definition: string): Promise<void> {
    if (!definition.trim()) throw new Error("释义不能为空");
    // Only replace the version the user just compared. Never recreate a removed word.
    await this.writeWord(entry.term_key,
      "UPDATE vocabulary SET definition=$1, updated_at=$2 WHERE term_key=$3 AND definition=$4",
      [definition, new Date().toISOString(), entry.term_key, entry.definition],
    );
  }
  async updateNotes(termKey: string, notes: string): Promise<void> {
    await this.writeWord(termKey,
      "UPDATE vocabulary SET notes=$1, updated_at=$2 WHERE term_key=$3",
      [notes, new Date().toISOString(), termKey],
    );
  }
  private async writeWord(key: string, sql: string, values: unknown[]) {
    const result = await this.db.execute(sql, values);
    if (result.rowsAffected === 1) return;
    // Read the winning version for the conflict UI only. The write itself is atomic.
    const [current] = await this.db.select<WordEntry>("SELECT * FROM vocabulary WHERE term_key=$1", [key]);
    throw new WordConflict(key, current ?? null);
  }
  async save(entry: WordEntry, original?: WordEntry): Promise<void> {
    if (!entry.definition.trim()) throw new Error("释义不能为空");
    if (!original) {
      await this.writeWord(entry.term_key, "UPDATE vocabulary SET definition=$1, context=$2, notes=$3, mastered=$4, updated_at=$5, book_id=$7 WHERE term_key=$6 AND updated_at=$8",
        [entry.definition, entry.context, entry.notes, entry.mastered ? 1 : 0, new Date().toISOString(), entry.term_key, entry.book_id ?? "default", entry.updated_at]);
      return;
    }
    if (original.term_key !== entry.term_key) throw new Error("无法将修改保存到其他词条");
    const fields = changedFields(original, entry);
    if (!fields.length) return;
    // Only fixed column names from editable enter the SQL. Unchanged fields
    // can be edited in another view without blocking or being overwritten.
    const set = fields.map((field, i) => `${field}=$${i + 1}`);
    const match = fields.map((field, i) => `${field}=$${fields.length + 3 + i}`);
    await this.writeWord(entry.term_key,
      `UPDATE vocabulary SET ${set.join(", ")}, updated_at=$${fields.length + 1} WHERE term_key=$${fields.length + 2} AND ${match.join(" AND ")}`,
      [...fields.map((field) => entry[field] ?? "default"), new Date().toISOString(), entry.term_key,
        ...fields.map((field) => original[field] ?? "default")],
    );
  }
  async remove(key: string, original?: WordEntry): Promise<void> {
    if (!original) return this.writeWord(key, "DELETE FROM vocabulary WHERE term_key=$1", [key]);
    if (key !== original.term_key) throw new Error("词条不匹配，未能移出");
    await this.writeWord(key,
      "DELETE FROM vocabulary WHERE term_key=$1 AND updated_at=$2 AND definition=$3 AND context=$4 AND notes=$5 AND mastered=$6 AND book_id=$7",
      [key, original.updated_at, original.definition, original.context, original.notes, original.mastered, original.book_id ?? "default"],
    );
  }
}
