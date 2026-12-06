import { ArrowUpRight, Plus } from "lucide-react";
import type { VocabularyBook, WordEntry } from "./VocabularyRepository";

export function BookCover({ name, isDefault = false }: { name: string; isDefault?: boolean }) {
  return <span aria-hidden="true" className={`wordbook-cover${isDefault ? " wordbook-cover-default" : ""}`}>
    <span className="wordbook-cover-label">{isDefault ? "生词本" : name.slice(0, 8)}</span>
    <span className="wordbook-cover-mark">方寸</span>
  </span>;
}

export function BookShelf({ books, entries, query, ready, onOpen, onCreate }: {
  books: VocabularyBook[]; entries: WordEntry[]; query: string; ready: boolean;
  onOpen: (id: string) => void; onCreate: () => void;
}) {
  const matches = (book: VocabularyBook) => book.name.toLowerCase().includes(query.trim().toLowerCase());
  const defaultBook = books.find((book) => book.id === "default" && matches(book));
  const customBooks = books.filter((book) => book.id !== "default" && matches(book));
  const card = (book: VocabularyBook) => {
    const words = entries.filter((entry) => (entry.book_id ?? "default") === book.id);
    const mastered = words.filter((entry) => entry.mastered).length;
    const progress = words.length > 0 ? Math.round((mastered / words.length) * 100) : 0;
    return <button className="wordbook-row" key={book.id} onClick={() => onOpen(book.id)}>
      <BookCover name={book.name} isDefault={book.id === "default"} />
      <span className="wordbook-info"><strong>{book.name}</strong>
        <span className="wordbook-count"><b>{words.length}</b> 词 <span>· {mastered} 已掌握</span></span>
        <span className="wordbook-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>
        <span className="wordbook-preview">{words.length ? words.slice(0, 3).map((word) => word.term).join(" · ") : book.id === "default" ? "未分类的收藏，先收在这里" : "下一次遇到的好词，收进这一本"}</span>
      </span><ArrowUpRight className="wordbook-open" size={18} />
    </button>;
  };
  return <div className="wordbook-library" aria-label="选择单词本">
    {defaultBook && <section className="wordbook-default-section"><header><h2>默认单词本</h2><button className="dictionary-clear" onClick={() => onOpen("all")}>查看全部单词 →</button></header>{card(defaultBook)}</section>}
    {!defaultBook && <button className="dictionary-clear" onClick={() => onOpen("all")}>查看全部单词 →</button>}
    <section className="wordbook-custom-section"><header><h2>自建单词本 <span>{books.filter((book) => book.id !== "default").length} 本</span></h2><button className="button-secondary" disabled={!ready} onClick={onCreate}><Plus size={15} />新建单词本</button></header>
      <div className="wordbook-grid">{customBooks.map(card)}</div>
      {ready && !customBooks.length && <div className="wordbook-empty"><p>{query ? "没有匹配的自建单词本" : "按你的兴趣，收成一本"}</p><span>{query ? "试试其他名称，或清空搜索。" : "课程里的生词、论文里的术语，都可以有自己的位置。"}</span></div>}
      {!ready && <p role="status">正在读取单词本…</p>}
    </section>
  </div>;
}
