import { Plus } from "lucide-react";
import type { VocabularyBook, WordEntry } from "./VocabularyRepository";

export function BookCover({ name, isDefault = false }: { name: string; isDefault?: boolean }) {
  return <span aria-hidden="true" className={`wordbook-cover${isDefault ? " wordbook-cover-default" : ""}`}>
    <span className="wordbook-cover-label">{isDefault ? "词" : Array.from(name)[0]}</span>
  </span>;
}

export function BookShelf({ books, entries, query, ready, lastOpenedId, onOpen, onCreate }: {
  books: VocabularyBook[]; entries: WordEntry[]; query: string; ready: boolean; lastOpenedId?: string;
  onOpen: (id: string) => void; onCreate: () => void;
}) {
  const search = query.trim().toLowerCase();
  const visibleBooks = books.filter((book) => book.name.toLowerCase().includes(search));
  const card = (book: VocabularyBook) => {
    const words = entries.filter((entry) => (entry.book_id ?? "default") === book.id);
    const mastered = words.filter((entry) => entry.mastered).length;
    const progress = words.length > 0 ? Math.round((mastered / words.length) * 100) : 0;
    return <button className="wordbook-row" key={book.id} onClick={() => onOpen(book.id)}>
      <BookCover name={book.name} isDefault={book.id === "default"} />
      <span className="wordbook-info">
        <span className="wordbook-title"><strong>{book.name}</strong> {book.id === lastOpenedId && <span>上次打开</span>}</span>{" "}
        <span className="wordbook-count"><span><b>{words.length}</b> 词</span> <span className={words.length === mastered ? "sr-only" : undefined}>· {words.length - mastered} 待复习</span> <span className={mastered === 0 ? "sr-only" : undefined}>· {mastered} 已掌握</span></span>{" "}
        <span className="wordbook-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>
        {words.length > 0 && <span className="wordbook-preview">{words.slice(0, 3).map((word) => word.term).join(" · ")}</span>}
      </span>
    </button>;
  };
  return <section className="wordbook-library" aria-label="选择单词本">
    <header>
      <h2>{search ? "匹配的单词本" : "我的单词本"} <span>{visibleBooks.length} 本</span></h2>
      <button className="dictionary-clear" onClick={() => onOpen("all")}>查看全部单词</button>
      <button className="button-secondary" disabled={!ready} onClick={onCreate}><Plus size={15} />新建单词本</button>
    </header>
    <div className="wordbook-grid">{visibleBooks.map(card)}</div>
    {ready && !visibleBooks.length && <div className="wordbook-empty">
      {!search && <img src="/tool-art/vocabulary.svg" width={64} height={64} alt="" />}
      <p>{search ? "没有匹配的单词本" : "还没有单词本"}</p>
    </div>}
    {!ready && <p role="status">正在读取单词本…</p>}
  </section>;
}
