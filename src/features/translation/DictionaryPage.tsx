import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Languages,
  Plus,
  RotateCcw,
  Search,
  Volume2,
  X,
} from "lucide-react";
import { BookNameDialog } from "./BookNameDialog";
import { BookDeleteDialog } from "./BookDeleteDialog";
import { DictionaryNotice } from "./DictionaryNotice";
import { BookCover, BookShelf } from "./BookShelf";
import "./dictionary.css";
import { getAiServiceConfig, type AiServiceConfig } from "../../shared/aiService";
import { initializeDatabase } from "../../shared/db/database";
import { startTranslation } from "./translationService";
import { TranslationResult } from "./TranslationResult";
import { VocabularyRepository, wordKey, type WordEntry, type VocabularyBook } from "./VocabularyRepository";

const RECENT_TERMS_KEY = "fangcun:dictionary:recent";
const RESULT_CACHE_KEY = "fangcun:dictionary:result-cache";
const MAX_RECENT_TERMS = 8;
const MAX_CACHED_RESULTS = 30;

function readRecentTerms(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_TERMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, MAX_RECENT_TERMS);
  } catch {
    return [];
  }
}

function writeRecentTerms(terms: string[]) {
  try {
    if (terms.length === 0) window.localStorage.removeItem(RECENT_TERMS_KEY);
    else window.localStorage.setItem(RECENT_TERMS_KEY, JSON.stringify(terms.slice(0, MAX_RECENT_TERMS)));
  } catch { /* localStorage is optional */ }
}

function readResultCache(): Map<string, string> {
  try {
    const raw = window.localStorage.getItem(RESULT_CACHE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Map();
    const entries = parsed.filter(
      (item): item is [string, string] =>
        Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "string",
    );
    return new Map(entries.slice(0, MAX_CACHED_RESULTS));
  } catch {
    return new Map();
  }
}

function writeResultCache(cache: Map<string, string>) {
  try {
    const serialized = Array.from(cache.entries()).slice(0, MAX_CACHED_RESULTS);
    window.localStorage.setItem(RESULT_CACHE_KEY, JSON.stringify(serialized));
  } catch { /* localStorage is optional */ }
}

function splitPhonetics(text: string) {
  const match = /^(?:\*\*)?音标(?:\*\*)?[：:]\s*(.+?)(?:\*\*)?\s*$/m.exec(text);
  if (!match || match.index === undefined) return { phonetics: "", body: text };
  const body = `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`.replace(/^\s*\n/, "").trimStart();
  return { phonetics: match[1].trim(), body };
}

function extractCoreGloss(definition: string): string {
  const { body } = splitPhonetics(definition);
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.replace(/^[-*•\d.)]+\s*/, "").replace(/\*\*/g, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("英文：") && !line.startsWith("中文："));
  const joined = lines.slice(0, 2).join("；");
  return joined.length > 76 ? `${joined.slice(0, 75)}…` : joined;
}

function speakTerm(value: string) {
  const clean = value.trim();
  if (!clean || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = /[\u4e00-\u9fff]/.test(clean) ? "zh-CN" : "en-US";
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
  } catch { /* speechSynthesis is optional */ }
}

export function TranslationNav() {
  return (
    <nav className="language-tabs" aria-label="语言工具">
      <NavLink to="/tools/translation"><Languages aria-hidden="true" size={14} />翻译</NavLink>
      <NavLink to="/tools/dictionary"><BookOpen aria-hidden="true" size={14} />查词</NavLink>
      <NavLink to="/tools/vocabulary"><BookMarked aria-hidden="true" size={14} />单词本</NavLink>
    </nav>
  );
}

export function DictionaryPage({
  notebook = false,
  embedded = false,
  initialTerm = "",
  initialContext = "",
}: {
  notebook?: boolean;
  embedded?: boolean;
  initialTerm?: string;
  initialContext?: string;
}) {
  const [term, setTerm] = useState(initialTerm);
  const [queriedTerm, setQueriedTerm] = useState("");
  const [context, setContext] = useState(initialContext);
  const [result, setResult] = useState("");
  const [complete, setComplete] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookupElapsed, setLookupElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const dismissNotice = useCallback(() => setNotice(""), []);
  const [error, setError] = useState("");
  const [config, setConfig] = useState<AiServiceConfig | null>(null);
  const [entries, setEntries] = useState<WordEntry[]>([]);
  const [books, setBooks] = useState<VocabularyBook[]>([]);
  const [bookId, setBookId] = useState("default");
  const [activeBook, setActiveBook] = useState("shelf");
  const [creatingBook, setCreatingBook] = useState(false);
  const [renamingBook, setRenamingBook] = useState<VocabularyBook | null>(null);
  const [bookQuery, setBookQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [removingBook, setRemovingBook] = useState<VocabularyBook | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<WordEntry | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [repo, setRepo] = useState<VocabularyRepository | null>(null);
  const [recentTerms, setRecentTerms] = useState<string[]>(() => readRecentTerms());
  const [copiedResult, setCopiedResult] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [maskMeanings, setMaskMeanings] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const [quickNote, setQuickNote] = useState("");
  const request = useRef<ReturnType<typeof startTranslation> | null>(null);
  const revision = useRef(0);
  const resultCacheRef = useRef<Map<string, string>>(readResultCache());

  useEffect(() => {
    let alive = true;
    void initializeDatabase().then(async (db) => {
      const store = new VocabularyRepository(db);
      const words = await store.list();
      const savedBooks = await store.books();
      if (alive) { setRepo(store); setEntries(words); setBooks(savedBooks); }
    }).catch((e) => { if (alive) setError(String(e)); });
    if (!embedded && !notebook) {
      void getAiServiceConfig().then((value) => { if (alive) setConfig(value); }).catch(() => {});
    }
    return () => { alive = false; revision.current++; void request.current?.cancel().catch(() => undefined); };
  }, [notebook, embedded]);

  useEffect(() => {
    if (!busy) { setLookupElapsed(0); return; }
    const started = Date.now();
    setLookupElapsed(0);
    const timer = window.setInterval(() => setLookupElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const stop = () => {
    revision.current++;
    void request.current?.cancel().catch((e) => setError(String(e)));
    request.current = null;
    setBusy(false);
  };
  const invalidate = () => {
    stop();
    setResult("");
    setComplete(false);
    setFromCache(false);
    setCopiedResult(false);
    setNotice("");
    setError("");
  };
  const recordRecentTerm = (value: string) => {
    const clean = value.trim();
    if (!clean) return;
    setRecentTerms((current) => {
      const next = [clean, ...current.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENT_TERMS);
      writeRecentTerms(next);
      return next;
    });
  };
  const cacheLookupResult = (lookupTerm: string, lookupContext: string, output: string) => {
    const key = `${wordKey(lookupTerm)}::${lookupContext.trim()}`;
    const next = new Map<string, string>([[key, output]]);
    for (const [existingKey, existingValue] of resultCacheRef.current.entries()) {
      if (existingKey !== key && next.size < MAX_CACHED_RESULTS) next.set(existingKey, existingValue);
    }
    resultCacheRef.current = next;
    writeResultCache(next);
  };

  const lookup = async (overrideTerm?: string, forceApi = false) => {
    const targetTerm = (overrideTerm ?? term).trim();
    if (overrideTerm !== undefined) setTerm(overrideTerm);
    invalidate();
    if (!targetTerm || [...targetTerm].length > 120 || [...context].length > 2000) {
      setError("请输入 120 字以内的单词或短语，原句不超过 2000 字");
      return;
    }
    recordRecentTerm(targetTerm);
    setQueriedTerm(targetTerm);

    const normalizedKey = wordKey(targetTerm);
    const cacheKey = `${normalizedKey}::${context.trim()}`;
    if (!forceApi) {
      const cached = resultCacheRef.current.get(cacheKey);
      if (cached) {
        setResult(cached);
        setComplete(true);
        setFromCache(true);
        return;
      }
      if (!context.trim()) {
        const saved = entries.find((entry) => entry.term_key === normalizedKey);
        if (saved?.definition.trim()) {
          setResult(saved.definition);
          setComplete(true);
          setFromCache(true);
          return;
        }
      }
    }

    const version = revision.current;
    setBusy(true);
    try {
      const active = startTranslation(targetTerm, "zh", (delta) => {
        if (revision.current === version) setResult((value) => value + delta);
      }, undefined, context);
      request.current = active;
      const output = await active.result;
      if (revision.current === version) {
        setResult(output);
        setComplete(true);
        cacheLookupResult(targetTerm, context, output);
      }
    } catch (e) { if (revision.current === version) setError(String(e)); }
    finally { if (revision.current === version) { setBusy(false); request.current = null; } }
  };

  const copyDefinition = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopiedResult(true);
      window.setTimeout(() => setCopiedResult(false), 1800);
    } catch {
      setError("复制释义失败，请手动选中复制");
    }
  };

  const mutate = async (action: (store: VocabularyRepository) => Promise<void>) => {
    if (!repo || saving) return;
    setSaving(true);
    setError("");
    try {
      await action(repo);
      setEntries(await repo.list());
      setBooks(await repo.books());
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  };

  const activeWordKey = wordKey(queriedTerm || term);
  const savedEntry = activeWordKey ? entries.find((entry) => entry.term_key === activeWordKey) ?? null : null;
  const savedBookName = savedEntry
    ? books.find((book) => book.id === (savedEntry.book_id ?? "default"))?.name ?? "默认单词本"
    : "";

  useEffect(() => {
    setQuickNote(savedEntry?.notes ?? "");
  }, [savedEntry?.term_key, savedEntry?.notes]);

  const canSyncSavedEntry = Boolean(
    savedEntry && complete && result.trim() && (
      result.trim() !== savedEntry.definition.trim()
      || (context.trim() !== "" && context.trim() !== savedEntry.context.trim())
    ),
  );

  const visible = entries
    .filter((entry) =>
      (activeBook === "all" || (entry.book_id ?? "default") === activeBook)
      && (filter === "all" || Boolean(entry.mastered) === (filter === "mastered"))
      && [entry.term, entry.definition, entry.context, entry.notes]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => sort === "alphabetical" ? a.term.localeCompare(b.term) : b.updated_at.localeCompare(a.updated_at));

  const openBook = (id: string) => {
    setActiveBook(id);
    setQuery("");
    setFilter("all");
    setExpandAll(false);
    setMaskMeanings(false);
    setRevealedKeys(new Set());
    setEditing(null);
    setRemovingBook(null);
    setNotice("");
  };
  const currentBook = books.find((book) => book.id === activeBook);
  const displayedResult = splitPhonetics(result);
  const masteredTotal = entries.filter((entry) => entry.mastered).length;
  const headingTerm = (result || busy) ? (queriedTerm || term) : "";

  return (
    <section className={`translation-page dictionary-page${embedded ? " dictionary-embedded" : ""}`}>
      {!embedded && (
        <header className="language-studio-header">
          <div className="language-studio-left">
            <Link className="formula-back-link" to="/tools">
              <ArrowLeft aria-hidden="true" size={14} />返回工具箱
            </Link>
            <TranslationNav />
          </div>
          <div className="language-studio-right">
            {notebook ? (
              <span className="dictionary-header-badge">
                {books.length} 本词集 · {entries.length} 词 · {masteredTotal} 已掌握
              </span>
            ) : (
              <div className="translation-service studio-service-pill">
                <span className="translation-service-status" aria-hidden="true" />
                <span>
                  {config?.configured
                    ? `${config.displayName} · ${config.provider === "kimi" && config.model === "kimi-k3" ? "kimi-k2.6" : config.model}`
                    : "使用设置中的 AI 服务"}
                </span>
                <Link to="/settings">{config?.configured ? "更换" : "配置 API"}</Link>
              </div>
            )}
          </div>
        </header>
      )}

      {error && <p role="alert" className="translation-error">{error}</p>}
      {notice && <DictionaryNotice message={notice} onDismiss={dismissNotice} />}

      {(creatingBook || renamingBook) && (
        <BookNameDialog
          initialName={renamingBook?.name}
          onClose={() => { setCreatingBook(false); setRenamingBook(null); }}
          onSave={async (name) => {
            if (!repo) throw new Error("数据库尚未就绪");
            if (renamingBook) await repo.renameBook(renamingBook.id, name);
            else {
              const id = await repo.createBook(name);
              setBookId(id);
              if (savedEntry) {
                await repo.moveBook(savedEntry.term_key, id);
                setNotice(`已新建并移至「${name.trim()}」`);
              }
            }
            setEntries(await repo.list());
            setBooks(await repo.books());
            setCreatingBook(false);
            setRenamingBook(null);
          }}
        />
      )}

      {!notebook ? (
        <div className="dictionary-studio">
          <section className="dictionary-omnibar">
            <label htmlFor="lookup-term" className="sr-only">单词、短语或缩写</label>
            <div className="dictionary-omnibar-row">
              <div className="dictionary-search-field">
                <Search size={17} aria-hidden="true" />
                <input
                  id="lookup-term"
                  value={term}
                  maxLength={120}
                  onChange={(e) => { invalidate(); setTerm(e.target.value); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void lookup(); }}
                  placeholder="输入单词、短语或专业缩写（如 aquarium、sim-to-real、VLA）…"
                />
                {(term || context || result) && (
                  <button
                    type="button"
                    className="dictionary-inline-clear"
                    aria-label="清空"
                    onClick={() => { invalidate(); setTerm(""); setQueriedTerm(""); setContext(""); }}
                  >
                    <X aria-hidden="true" size={14} />
                  </button>
                )}
              </div>
              {busy ? (
                <button type="button" className="button-secondary dictionary-submit-btn" onClick={stop}>停止查词</button>
              ) : (
                <button
                  type="button"
                  className="button-primary dictionary-submit-btn"
                  disabled={!term.trim()}
                  onClick={() => void lookup()}
                >
                  查词
                </button>
              )}
            </div>

            <div className="dictionary-omnibar-meta">
              <details className="dictionary-context">
                <summary>
                  <span>添加原句</span>
                  <span className={context.trim() ? "dictionary-context-badge filled" : "dictionary-context-badge"}>
                    {context.trim() ? "已填写" : "可选"}
                  </span>
                </summary>
                <label htmlFor="lookup-context">原句（可选）</label>
                <textarea
                  id="lookup-context"
                  value={context}
                  maxLength={2000}
                  onChange={(e) => { invalidate(); setContext(e.target.value); }}
                  placeholder="粘贴包含这个词的论文或文章句子，查词会结合语境消歧…"
                />
              </details>

              {recentTerms.length > 0 && (
                <div className="dictionary-recent-inline" aria-label="最近查词">
                  <span className="dictionary-recent-label">最近</span>
                  <div className="dictionary-recent-chips">
                    {recentTerms.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className="dictionary-recent-chip"
                        onClick={() => void lookup(item)}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="dictionary-clear"
                    onClick={() => { setRecentTerms([]); writeRecentTerms([]); }}
                  >
                    清空历史
                  </button>
                </div>
              )}
            </div>
          </section>

          <article className="dictionary-result" aria-busy={busy}>
            <header className="dictionary-result-header">
              <div className="dictionary-headword-block">
                <div className="dictionary-headword-top">
                  <h2>{headingTerm || "输入一个词，开始速查"}</h2>
                  {headingTerm && (
                    <button
                      type="button"
                      className="dictionary-speak-btn"
                      aria-label="朗读发音"
                      title="朗读发音"
                      onClick={() => speakTerm(headingTerm)}
                    >
                      <Volume2 aria-hidden="true" size={16} />
                    </button>
                  )}
                  {fromCache && result && <span className="dictionary-cache-tag">本地秒开</span>}
                </div>
                {displayedResult.phonetics ? (
                  <p className="dictionary-phonetics" aria-label="音标">{displayedResult.phonetics}</p>
                ) : (
                  <p className="dictionary-subtitle-hint">
                    {busy
                      ? `正在生成释义${lookupElapsed > 0 ? ` · ${lookupElapsed}s` : "…"}`
                      : result
                        ? "AI 语境释义 · 建议结合原句核对"
                        : "支持音标、核心义项、搭配与双语例句，已查过的词本地秒开"}
                  </p>
                )}
              </div>

              {result && (
                <div className="dictionary-toolbar">
                  {fromCache && (
                    <button
                      type="button"
                      className="dictionary-action-btn"
                      title="重新调用 AI 生成释义"
                      onClick={() => void lookup(undefined, true)}
                    >
                      <RotateCcw aria-hidden="true" size={13} />
                      <span>重查</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="dictionary-action-btn"
                    title="复制完整释义"
                    onClick={() => void copyDefinition()}
                  >
                    {copiedResult ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
                    <span>{copiedResult ? "已复制" : "复制"}</span>
                  </button>

                  <div className="vocab-collect-capsule">
                    <select
                      aria-label="收藏到哪个单词本"
                      value={savedEntry ? (savedEntry.book_id ?? "default") : bookId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setBookId(nextId);
                        if (savedEntry) {
                          const targetName = books.find((b) => b.id === nextId)?.name ?? "默认单词本";
                          void mutate(async (store) => {
                            await store.moveBook(savedEntry.term_key, nextId);
                            setNotice(`已移至「${targetName}」`);
                          });
                        }
                      }}
                    >
                      {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
                    </select>
                    <button
                      type="button"
                      className="vocab-newbook-btn"
                      aria-label="新建单词本"
                      title="新建单词本"
                      onClick={() => setCreatingBook(true)}
                    >
                      <Plus aria-hidden="true" size={14} />
                    </button>
                    {savedEntry ? (
                      <button
                        type="button"
                        className="vocab-collect-btn is-saved"
                        disabled={saving}
                        onClick={() => setNotice(`已收藏于「${savedBookName}」，可在下方补充笔记或取消收藏`)}
                      >
                        <Check aria-hidden="true" size={14} />已收藏
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="vocab-collect-btn"
                        disabled={!complete || busy || !repo || saving}
                        onClick={() => void mutate(async (store) => {
                          const added = await store.add(term, result, context, bookId);
                          setNotice(added ? "已收藏到单词本" : "已收录此词，旧释义未覆盖；可在单词本编辑补充语境");
                        })}
                      >
                        <Bookmark aria-hidden="true" size={14} />收藏到单词本
                      </button>
                    )}
                  </div>
                </div>
              )}
            </header>

            {savedEntry && result && (
              <div className="dictionary-saved-strip">
                <span className="dictionary-saved-tag">已收录于「{savedBookName}」</span>
                <input
                  className="dictionary-quick-note"
                  value={quickNote}
                  placeholder="补充一句记忆备注（回车或失焦自动保存）…"
                  aria-label="快速备注"
                  onChange={(e) => setQuickNote(e.target.value)}
                  onBlur={() => {
                    if (quickNote !== (savedEntry.notes ?? "")) {
                      void mutate(async (store) => {
                        await store.save({ ...savedEntry, notes: quickNote });
                        setNotice("备注已保存");
                      });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                  }}
                />
                {canSyncSavedEntry && (
                  <button
                    type="button"
                    className="dictionary-saved-action"
                    disabled={saving}
                    onClick={() => void mutate(async (store) => {
                      await store.upsert(queriedTerm || term, result, context, savedEntry.book_id ?? bookId);
                      setNotice("已更新单词本中的释义与原句");
                    })}
                  >
                    同步最新释义
                  </button>
                )}
                <button
                  type="button"
                  className="dictionary-saved-remove"
                  disabled={saving}
                  onClick={() => void mutate(async (store) => {
                    await store.remove(savedEntry.term_key);
                    setNotice("已移出单词本");
                  })}
                >
                  取消收藏
                </button>
              </div>
            )}

            {result ? (
              <div className="dictionary-result-body">
                <TranslationResult text={displayedResult.body} busy={busy} dictionary />
              </div>
            ) : (
              <div className="dictionary-empty">
                <BookOpen size={30} strokeWidth={1.35} />
                <p>
                  {busy
                    ? `正在查询「${queriedTerm || term}」${lookupElapsed > 0 ? `（已等待 ${lookupElapsed} 秒）` : "…"}`
                    : "输入单词、短语或专业缩写"}
                </p>
                <span>
                  {busy && lookupElapsed >= 3
                    ? "推理模型（如 MiniMax-M4）会先完成内部思考再流式输出；若追求秒级首字，可在设置切换非推理轻量模型。"
                    : "词性与核心释义 · 语境消歧 · 高频搭配 · 双语例句"}
                </span>
              </div>
            )}
          </article>

          <p className="translation-privacy">
            AI 查词并非权威词典，请核对释义与例句。主动查词时，单词、原句和已保存背景会发送给已配置的 API；已查词条会缓存在本地实现秒开，收藏记录保存在方寸本地数据库。
          </p>
        </div>
      ) : (
        <>
          {activeBook === "shelf" ? (
            <>
              <div className="wordbook-search">
                <Search size={16} aria-hidden="true" />
                <input
                  aria-label="搜索词集"
                  placeholder="搜索单词本"
                  value={bookQuery}
                  onChange={(e) => setBookQuery(e.target.value)}
                />
              </div>
              <BookShelf
                books={books}
                entries={entries}
                query={bookQuery}
                ready={!!repo}
                onOpen={openBook}
                onCreate={() => setCreatingBook(true)}
              />
            </>
          ) : (
            <>
              <button className="dictionary-clear wordbook-back" onClick={() => openBook("shelf")}>
                <ArrowLeft size={14} /> 返回所有单词本
              </button>
              <div className="book-detail-heading">
                <div className="wordbook-detail-title">
                  <BookCover name={currentBook?.name ?? "全部单词"} isDefault={activeBook === "default"} />
                  <div>
                    <h2>{currentBook?.name ?? "全部单词"}</h2>
                    <p>
                      {entries.filter((entry) => activeBook === "all" || (entry.book_id ?? "default") === activeBook).length} 个单词 · 保留释义与阅读语境
                    </p>
                  </div>
                </div>
                {currentBook && currentBook.id !== "default" && (
                  <div>
                    <button className="button-secondary" disabled={saving} onClick={() => setRenamingBook(currentBook)}>重命名</button>
                    <button
                      className="dictionary-clear"
                      disabled={saving}
                      onClick={() => { setError(""); setRemovingBook(currentBook); }}
                    >
                      删除当前单词本
                    </button>
                  </div>
                )}
              </div>

              {removingBook && (
                <BookDeleteDialog
                  name={removingBook.name}
                  count={entries.filter((entry) => entry.book_id === removingBook.id).length}
                  saving={saving}
                  error={error}
                  onClose={() => setRemovingBook(null)}
                  onConfirm={() => void mutate(async (store) => {
                    await store.removeBook(removingBook.id);
                    if (bookId === removingBook.id) setBookId("default");
                    setActiveBook("default");
                    setEditing(null);
                    setRemovingBook(null);
                    setNotice("单词本已删除，其中的单词已保留在默认单词本");
                  })}
                />
              )}

              <div className="vocabulary-toolbar">
                <input
                  aria-label="搜索单词本"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索单词、释义、原句或备注"
                />
                <select aria-label="单词排序" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="recent">最近更新</option>
                  <option value="alphabetical">字母 A–Z</option>
                </select>
                <select aria-label="学习状态" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="all">全部</option>
                  <option value="learning">待学习</option>
                  <option value="mastered">已掌握</option>
                </select>
                {visible.length > 0 && (
                  <>
                    <button
                      type="button"
                      className={maskMeanings ? "button-secondary vocabulary-expand-toggle active" : "button-secondary vocabulary-expand-toggle"}
                      onClick={() => { setMaskMeanings((v) => !v); setRevealedKeys(new Set()); }}
                    >
                      {maskMeanings ? <Eye aria-hidden="true" size={14} /> : <EyeOff aria-hidden="true" size={14} />}
                      {maskMeanings ? "显示释义" : "遮住自测"}
                    </button>
                    <button
                      type="button"
                      className="button-secondary vocabulary-expand-toggle"
                      onClick={() => setExpandAll((value) => !value)}
                    >
                      {expandAll ? "收起全部" : "展开全部"}
                    </button>
                  </>
                )}
                <span>{visible.length} 个单词</span>
              </div>

              {repo && !visible.length && (
                <div className="dictionary-empty">
                  <BookOpen size={30} />
                  <p>{query || filter !== "all" ? "没有匹配的单词" : "这里还没有单词"}</p>
                  <Link to="/tools/dictionary">去查词，收藏你的第一个词 →</Link>
                </div>
              )}

              {visible.map((entry) => {
                const entryPhonetics = splitPhonetics(entry.definition).phonetics;
                const gloss = extractCoreGloss(entry.definition);
                const isMasked = maskMeanings && !revealedKeys.has(entry.term_key);
                return (
                  <article className="vocabulary-entry" key={entry.term_key}>
                    <header>
                      <div className="vocabulary-entry-title">
                        <h2>{entry.term}</h2>
                        <button
                          type="button"
                          className="dictionary-speak-btn small"
                          aria-label={`朗读 ${entry.term}`}
                          title="朗读发音"
                          onClick={() => speakTerm(entry.term)}
                        >
                          <Volume2 aria-hidden="true" size={14} />
                        </button>
                        {entryPhonetics && (
                          <span className="vocabulary-phonetic-mini" aria-hidden="true">{entryPhonetics}</span>
                        )}
                      </div>
                      <span className={`vocabulary-status-pill ${entry.mastered ? "mastered" : "learning"}`}>
                        {books.find((book) => book.id === (entry.book_id ?? "default"))?.name} · {entry.mastered ? "已掌握" : "待学习"}
                      </span>
                    </header>

                    {editing?.term_key === entry.term_key ? (
                      <div className="vocabulary-edit-form">
                        <label>所属单词本
                          <select
                            aria-label="所属单词本"
                            value={editing.book_id ?? "default"}
                            onChange={(e) => setEditing({ ...editing, book_id: e.target.value })}
                          >
                            {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
                          </select>
                        </label>
                        <label>释义<textarea aria-label="编辑释义" value={editing.definition} onChange={(e) => setEditing({ ...editing, definition: e.target.value })} /></label>
                        <label>原句<textarea aria-label="编辑原句" value={editing.context} onChange={(e) => setEditing({ ...editing, context: e.target.value })} /></label>
                        <label>备注<textarea aria-label="编辑备注" value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></label>
                        <div className="vocabulary-edit-actions">
                          <button
                            className="button-primary"
                            disabled={saving}
                            onClick={() => void mutate(async (store) => { await store.save(editing); setEditing(null); })}
                          >
                            保存修改
                          </button>
                          <button className="button-secondary" disabled={saving} onClick={() => setEditing(null)}>取消编辑</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {gloss && (
                          <p
                            aria-hidden="true"
                            className={isMasked ? "vocabulary-gloss-preview masked" : "vocabulary-gloss-preview"}
                            title={isMasked ? "点击偷看释义" : undefined}
                            onClick={() => {
                              if (!maskMeanings) return;
                              setRevealedKeys((current) => {
                                const next = new Set(current);
                                if (next.has(entry.term_key)) next.delete(entry.term_key);
                                else next.add(entry.term_key);
                                return next;
                              });
                            }}
                          >
                            {gloss}
                          </p>
                        )}
                        <details
                          className="vocabulary-details"
                          key={`${entry.term_key}-${expandAll ? "open" : "closed"}`}
                          open={expandAll}
                        >
                          <summary>
                            <span>查看释义与语境</span>
                            <ChevronDown aria-hidden="true" size={14} className="vocabulary-details-chevron" />
                          </summary>
                          <div className="vocabulary-details-body">
                            <TranslationResult text={entry.definition} busy={false} dictionary />
                            {entry.context && <blockquote>{entry.context}</blockquote>}
                            {entry.notes && <p className="vocabulary-note">备注：{entry.notes}</p>}
                          </div>
                        </details>
                        <div className="translation-input-actions">
                          <button
                            className="button-secondary"
                            disabled={saving}
                            onClick={() => void mutate((store) => store.save({ ...entry, mastered: entry.mastered ? 0 : 1 }))}
                          >
                            {entry.mastered ? "已掌握 · 改为待学习" : "标记已掌握"}
                          </button>
                          <button className="button-secondary" disabled={saving} onClick={() => setEditing({ ...entry })}>编辑</button>
                          <button className="button-secondary" disabled={saving} onClick={() => setRemoving(entry.term_key)}>取消收藏</button>
                        </div>
                        {removing === entry.term_key && (
                          <div role="alert" className="vocabulary-remove-confirm">
                            <span>取消收藏会删除本机这条单词记录。</span>
                            <div>
                              <button
                                className="button-danger"
                                disabled={saving}
                                onClick={() => void mutate(async (store) => { await store.remove(entry.term_key); setRemoving(null); })}
                              >
                                确认取消收藏
                              </button>
                              <button className="button-secondary" onClick={() => setRemoving(null)}>保留</button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </article>
                );
              })}
            </>
          )}
          <p className="translation-privacy">单词本保存在方寸本地数据库中，包含在数据库备份里。浏览、编辑和收藏不会调用 API。</p>
        </>
      )}
    </section>
  );
}
