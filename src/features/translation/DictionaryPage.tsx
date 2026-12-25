import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Search,
  Volume2,
  X,
} from "lucide-react";
import { BookNameDialog } from "./BookNameDialog";
import { BookDeleteDialog } from "./BookDeleteDialog";
import { WordDialog } from "./WordDialog";
import { useUnsavedChanges } from "./useUnsavedChanges";
import { useQuickNote } from "./useQuickNote";
import { DictionaryNotice } from "./DictionaryNotice";
import { BookCover, BookShelf } from "./BookShelf";
import "./dictionary.css";
import { invoke } from "@tauri-apps/api/core";
import { getAiServiceConfig, type AiServiceConfig } from "../../shared/aiService";
import { initializeDatabase } from "../../shared/db/database";
import { startTranslation, type SelectionBarPreferences, type TranslationEngine } from "./translationService";
import { TranslationResult } from "./TranslationResult";
import { changedFields, VocabularyRepository, WordConflict, wordKey, type WordEntry, type VocabularyBook } from "./VocabularyRepository";
import { cacheDictionaryResult, dictionaryCacheKey, readResultCache, RESULT_CACHE_KEY, splitPhonetics, speakTerm } from "./dictionaryShared";
import { EngineSelector } from "./EngineSelector";

const RECENT_TERMS_KEY = "fangcun:dictionary:recent";
const LAST_BOOK_KEY = "fangcun:vocabulary:last-book";
const MAX_RECENT_TERMS = 8;
const RESULT_LABELS = { saved: "我的释义", cache: "本机缓存", online: "在线释义" };
type ResultSource = keyof typeof RESULT_LABELS;
type Comparison = { entry: WordEntry; source: "cache" | "online"; other: string };
const fieldNames = { definition: "释义", context: "原句", notes: "备注", mastered: "学习状态", book_id: "单词本" };

function CopyWordDraft({ value }: { value: string }) {
  const [copied, setCopied] = useState<{ value: string; message: string } | null>(null);
  return <>
    <button type="button" className="button-secondary" onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied({ value, message: "已复制" });
      } catch {
        setCopied({ value, message: "复制失败，请选中草稿手动复制。" });
      }
    }}>复制草稿</button>
    {copied?.value === value && <span role="status">{copied.message}</span>}
  </>;
}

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

export function TranslationNav() {
  return (
    <nav className="language-tabs" aria-label="语言工具">
      <NavLink to="/tools/translation">翻译</NavLink>
      <NavLink to="/tools/dictionary">查词</NavLink>
      <NavLink to="/tools/vocabulary">单词本</NavLink>
    </nav>
  );
}

export function DictionaryPage({
  notebook = false,
  embedded = false,
  initialEngine = "ai",
  initialTerm = "",
  initialContext = "",
}: {
  notebook?: boolean;
  embedded?: boolean;
  initialEngine?: TranslationEngine;
  initialTerm?: string;
  initialContext?: string;
}) {
  const [term, setTerm] = useState(initialTerm);
  const [queriedTerm, setQueriedTerm] = useState("");
  const [context, setContext] = useState(initialContext);
  const [lookupResult, setResult] = useState("");
  const [resultSource, setResultSource] = useState<ResultSource | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookupElapsed, setLookupElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const dismissNotice = useCallback(() => setNotice(""), []);
  const [errorState, setErrorState] = useState<{ message: string; fast?: boolean; forceApi?: boolean }>({ message: "" });
  const error = errorState.message;
  const fastError = Boolean(errorState.fast);
  const fastErrorForceApi = Boolean(errorState.forceApi);
  const setError = (next: string | ((current: string) => string), fast = false, forceApi = false) => {
    setErrorState((prev) => {
      const message = typeof next === "function" ? next(prev.message) : next;
      return { message, fast: Boolean(message) && fast, forceApi: Boolean(message) && fast && forceApi };
    });
  };
  const [config, setConfig] = useState<AiServiceConfig | null>(null);
  const [engine, setEngine] = useState<TranslationEngine>(initialEngine);
  const [entries, setEntries] = useState<WordEntry[]>([]);
  const activeWordKey = wordKey(queriedTerm || term);
  const savedEntry = activeWordKey ? entries.find((entry) => entry.term_key === activeWordKey) ?? null : null;
  const result = resultSource === "saved" ? savedEntry?.definition ?? "" : lookupResult;
  const [books, setBooks] = useState<VocabularyBook[]>([]);
  const [bookId, setBookId] = useState("default");
  const [activeBook, setActiveBook] = useState("shelf");
  const [lastOpenedId, setLastOpenedId] = useState(() => {
    try { return window.localStorage.getItem(LAST_BOOK_KEY) ?? ""; }
    catch { return ""; }
  });
  const [creatingBook, setCreatingBook] = useState(false);
  const [renamingBook, setRenamingBook] = useState<VocabularyBook | null>(null);
  const [bookQuery, setBookQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [removingBook, setRemovingBook] = useState<VocabularyBook | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<WordEntry | null>(null);
  const [original, setOriginal] = useState<WordEntry | null>(null);
  const [removing, setRemoving] = useState<WordEntry | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [repo, setRepo] = useState<VocabularyRepository | null>(null);
  const [recentTerms, setRecentTerms] = useState<string[]>(() => readRecentTerms());
  const [copiedResult, setCopiedResult] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [maskMeanings, setMaskMeanings] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const request = useRef<ReturnType<typeof startTranslation> | null>(null);
  const revision = useRef(0);
  const [cache, setCache] = useState(readResultCache);
  const loadingEntries = useRef<Promise<WordEntry[]> | null>(null);
  const noteSaved = useCallback((key: string, notes: string, complete: boolean) => {
    setEntries((words) => words.map((word) => word.term_key === key ? { ...word, notes } : word));
    if (complete) setNotice("备注已保存");
  }, []);
  const syncConflict = useCallback(({ key, current }: WordConflict) => {
    setEntries((words) => current
      ? words.map((word) => word.term_key === key ? current : word)
      : words.filter((word) => word.term_key !== key));
  }, []);
  const note = useQuickNote(repo, noteSaved, syncConflict);
  const noteActions = useRef<HTMLDivElement>(null);
  const editorActions = useRef<HTMLDivElement>(null);
  const quickNoteInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (note.failed) noteActions.current?.scrollIntoView?.({ block: "nearest" });
  }, [note.failed]);

  useEffect(() => {
    let alive = true;
    let storeRef: VocabularyRepository | null = null;
    const syncEntries = async () => {
      if (!storeRef) return;
      const [words, savedBooks] = await Promise.all([storeRef.list(), storeRef.books()]);
      if (alive) { setEntries(words); setBooks(savedBooks); }
    };
    loadingEntries.current = initializeDatabase().then(async (db) => {
      const store = new VocabularyRepository(db);
      storeRef = store;
      const words = await store.list();
      const savedBooks = await store.books();
      if (alive) { setRepo(store); setEntries(words); setBooks(savedBooks); }
      return words;
    }).catch((e) => { if (alive) setError(String(e)); return []; });
    if (!notebook) {
      void getAiServiceConfig().then((value) => { if (alive) setConfig(value); }).catch(() => {});
      if (!embedded && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        void invoke<SelectionBarPreferences>("get_selection_bar_preferences")
          .then((prefs) => {
            if (alive && prefs?.engine) setEngine(prefs.engine === "fast" ? "fast" : "ai");
          })
          .catch(() => {});
      }
    }
    const handleVocabularyChanged = () => { void syncEntries().catch(() => setError("单词本未能刷新，请重新打开")); };
    const updateHistory = () => {
      setRecentTerms(readRecentTerms());
      setCache(readResultCache());
    };
    window.addEventListener("storage", updateHistory);
    window.addEventListener("fangcun:vocabulary-changed", handleVocabularyChanged);
    return () => {
      alive = false;
      window.removeEventListener("storage", updateHistory);
      window.removeEventListener("fangcun:vocabulary-changed", handleVocabularyChanged);
      revision.current++;
      void request.current?.cancel().catch(() => undefined);
    };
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
    setResultSource(null);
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
  const clearHistory = () => {
    try {
      window.localStorage.removeItem(RECENT_TERMS_KEY);
      window.localStorage.removeItem(RESULT_CACHE_KEY);
      setRecentTerms([]);
      setCache(new Map());
      setNotice("已清空最近查词和本地释义缓存，单词本未更改");
    } catch {
      setError("未能清空本地记录，请重试");
    }
  };

  const lookup = async (overrideTerm?: string, forceApi = false, overrideEngine?: TranslationEngine) => {
    const beforeSave = revision.current;
    if (note.draft && (!await note.save() || beforeSave !== revision.current)) return;
    const targetTerm = (overrideTerm ?? term).trim();
    const activeEngine = overrideEngine ?? engine;
    if (forceApi && activeEngine === "ai" && config?.configured === false) {
      setError("在线重查需要配置 AI 服务，或切换到有道极速词典。");
      return;
    }
    if (overrideTerm !== undefined) setTerm(overrideTerm);
    invalidate();
    if (!targetTerm || [...targetTerm].length > 120 || [...context].length > 2000) {
      setError("请输入 120 字以内的单词或短语，原句不超过 2000 字");
      return;
    }
    recordRecentTerm(targetTerm);
    setQueriedTerm(targetTerm);

    const normalizedKey = wordKey(targetTerm);
    const cacheKey = dictionaryCacheKey(targetTerm, context, activeEngine);
    const version = revision.current;
    if (!forceApi) {
      // A first lookup can arrive before the local notebook has finished loading.
      if (!context.trim()) {
        const words = !repo && loadingEntries.current ? await loadingEntries.current : entries;
        if (revision.current !== version) return;
        const saved = words.find((entry) => entry.term_key === normalizedKey);
        if (saved?.definition.trim()) {
          setResult(saved.definition);
          setResultSource("saved");
          return;
        }
      }
      const cached = cache.get(cacheKey);
      if (cached) {
        setResult(cached);
        setResultSource("cache");
        return;
      }
    }

    if (activeEngine === "ai" && config?.configured === false) {
      setError("未找到本地释义，请选择有道极速词典或配置 AI 服务。");
      return;
    }
    setBusy(true);
    try {
      const onDelta = (delta: string) => {
        if (revision.current === version) setResult((value) => value + delta);
      };
      const active = activeEngine === "fast"
        ? startTranslation(targetTerm, "zh", onDelta, undefined, "", "fast")
        : startTranslation(targetTerm, "zh", onDelta, undefined, context);
      request.current = active;
      const output = await active.result;
      if (revision.current === version) {
        setResult(output);
        setResultSource("online");
        cacheDictionaryResult(cacheKey, output);
        setCache(readResultCache());
      }
    } catch (e) {
      if (revision.current !== version) return;
      if (forceApi) {
        setResult(result);
        setResultSource(resultSource);
      }
      setError(String(e), activeEngine === "fast", forceApi);
    }
    finally { if (revision.current === version) { setBusy(false); request.current = null; } }
  };

  const switchEngine = (nextEngine: TranslationEngine) => {
    if (nextEngine === engine) return;
    invalidate();
    setEngine(nextEngine);
    if (!embedded && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void invoke("set_selection_bar_engine", { engine: nextEngine }).catch(() => setError("本次已切换，未能保存下次划词的引擎设置"));
    }
  };

  const retryWithAi = () => {
    const targetTerm = (queriedTerm || term).trim();
    if (busy || !targetTerm || config?.configured === false) return;
    const forceApi = fastErrorForceApi;
    switchEngine("ai");
    void lookup(targetTerm, forceApi, "ai");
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

  // A failed read after a committed write must not offer to repeat that write.
  const refreshAfterWrite = async (store: VocabularyRepository) => {
    try {
      const [words, savedBooks] = await Promise.all([store.list(), store.books()]);
      setEntries(words);
      setBooks(savedBooks);
    } catch {
      setError((current) => current
        ? `${current} 列表未能刷新，请重新打开单词本。`
        : "已保存，但列表未能刷新，请重新打开单词本。");
    }
  };

  const mutate = async (action: (store: VocabularyRepository) => Promise<void>) => {
    if (!repo || saving) return false;
    setSaving(true);
    setError("");
    try {
      await action(repo);
      await refreshAfterWrite(repo);
      return true;
    } catch (e) {
      if (e instanceof WordConflict) {
        syncConflict(e);
        if (removing) setRemoving(null);
        if (comparison) {
          setComparison(e.current ? { ...comparison, entry: e.current } : null);
          setError(e.current ? "我的释义已更改。请重新对比后再决定是否更新。" : e.message);
          return false;
        }
      }
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
    finally { setSaving(false); }
  };

  const noteEntry = note.draft?.entry ?? (result && resultSource ? savedEntry : null);
  const savedBookName = savedEntry
    ? books.find((book) => book.id === (savedEntry.book_id ?? "default"))?.name ?? "默认单词本"
    : "";
  const targetBook = books.find((book) => book.id === bookId);

  const other = resultSource === "saved"
    ? cache.get(dictionaryCacheKey(queriedTerm, context, engine))
    : result;
  const alternative: Comparison | null = savedEntry && resultSource && other?.trim() && other.trim() !== savedEntry.definition.trim()
    ? { entry: savedEntry, source: resultSource === "online" ? "online" : "cache", other }
    : null;

  const current = editing && entries.find((entry) => entry.term_key === editing.term_key);
  const changes = editing && original ? changedFields(original, editing) : [];
  const dirty = changes.length > 0;
  const conflicting = current && original ? changes.filter((field) => current[field] !== original[field]) : [];
  const editorWarning = Boolean(editing && (!current || conflicting.length || error));
  useEffect(() => {
    if (editorWarning) editorActions.current?.scrollIntoView?.({ block: "nearest" });
  }, [editorWarning]);
  const resumeEdit = () => {
    if (!current || !editing) return;
    setOriginal(current);
    setEditing({ ...current, ...Object.fromEntries(changes.map((field) => [field, editing[field]])) });
    setError("");
  };
  const saveEdit = async () => {
    if (!editing || !original) return true;
    const saved = await mutate((store) => store.save(editing, original));
    if (!saved) return false;
    if (!notebook) {
      setResult(editing.definition);
      setResultSource("saved");
      setCopiedResult(false);
    }
    setEditing(null);
    return true;
  };
  const { requestLeave, leaveDialog } = useUnsavedChanges({ dirty, saving, onSave: saveEdit, label: "词条修改" });
  const closeEditor = () => requestLeave(() => { setEditing(null); setError(""); });
  const editWord = (entry: WordEntry) => requestLeave(() => {
    setError("");
    setOriginal(entry);
    setEditing({ ...entry });
  });
  const removeWord = (entry: WordEntry) => { setError(""); setRemoving(entry); };

  const editor = editing && (
    <div className="vocabulary-edit-form">
      <label>所属单词本
        <select aria-label="所属单词本" value={editing.book_id ?? "default"} disabled={saving}
          onChange={(event) => setEditing({ ...editing, book_id: event.target.value })}>
          {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
        </select>
      </label>
      <label>释义<textarea aria-label="编辑释义" disabled={saving} value={editing.definition} onChange={(e) => setEditing({ ...editing, definition: e.target.value })} /></label>
      <label>原句<textarea aria-label="编辑原句" disabled={saving} value={editing.context} onChange={(e) => setEditing({ ...editing, context: e.target.value })} /></label>
      <label>备注<textarea aria-label="编辑备注" disabled={saving} value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></label>
      {!current ? (
        <p role="alert" className="translation-error">词条已移出单词本，草稿仍在。请复制后再关闭。</p>
      ) : conflicting.length ? (
        <div className="dictionary-conflict">
          <p role="alert" className="translation-error">同一项已有新内容。请核对后继续编辑，草稿仍在。</p>
          {conflicting.map((field) => <p key={field}>最新{fieldNames[field]}　{(field === "book_id"
            ? books.find((book) => book.id === current.book_id)?.name ?? "默认单词本"
            : current[field]) || "（空）"}</p>)}
        </div>
      ) : error && <p role="alert" className="translation-error">{error}</p>}
      <div className="vocabulary-edit-actions" ref={editorActions}>
        {!current
          ? <CopyWordDraft value={`${editing.term}\n释义：${editing.definition}\n原句：${editing.context}\n备注：${editing.notes}`} />
          : conflicting.length
            ? <button type="button" className="button-secondary" disabled={saving} onClick={resumeEdit}>保留草稿继续编辑</button>
            : <button className="button-primary" disabled={saving} onClick={() => void saveEdit()}>保存修改</button>}
        <button className="button-secondary" disabled={saving} onClick={closeEditor}>取消编辑</button>
        {dirty && <small role="status">{saving ? "保存中…" : "尚未保存"}</small>}
      </div>
    </div>
  );

  // An editor must stay mounted even if another view removes its row during a refresh.
  const visible = (editing && !current ? [editing, ...entries] : entries)
    .filter((entry) => editing?.term_key === entry.term_key || (
      (activeBook === "all" || (entry.book_id ?? "default") === activeBook)
      && (filter === "all" || Boolean(entry.mastered) === (filter === "mastered"))
      && [entry.term, entry.definition, entry.context, entry.notes]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ))
    .sort((a, b) => sort === "alphabetical" ? a.term.localeCompare(b.term) : b.updated_at.localeCompare(a.updated_at));

  const openBook = (id: string) => {
    setActiveBook(id);
    if (id !== "shelf" && id !== "all") {
      setLastOpenedId(id);
      try { window.localStorage.setItem(LAST_BOOK_KEY, id); }
      catch { /* Keep the marker for this session when storage is unavailable. */ }
    }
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
    <section className={`translation-page dictionary-page${embedded ? " dictionary-embedded" : ""}`}
      data-unsaved={dirty || undefined} data-save-pending={saving || undefined}>
      {!embedded && (
        <header className="language-studio-header">
          <div className="language-studio-left">
            <Link className="utility-return" to="/tools">
              <ArrowLeft aria-hidden="true" size={15} />返回工具箱
            </Link>
            <TranslationNav />
          </div>
          {notebook && (
            <span className="dictionary-header-badge">
              {entries.length} 词{entries.length > masteredTotal && <> · {entries.length - masteredTotal} 待复习</>}{masteredTotal > 0 && <> · {masteredTotal} 已掌握</>}
            </span>
          )}
        </header>
      )}
      {!notebook && !embedded && (
        <EngineSelector engine={engine} config={config} onChange={switchEngine} dictionary />
      )}

      {error && !comparison && !removing && !removingBook && !editing && (
        <div className="translation-error translation-error-bar">
          <p role="alert">{error}</p>
          {fastError && engine === "fast" && !busy && !notebook && (embedded ? config?.configured === true : config?.configured !== false) && (queriedTerm || term.trim()) && (
            <button
              type="button"
              className="button-secondary translation-error-recovery"
              onClick={retryWithAi}
            >
              改用 AI 精译
            </button>
          )}
        </div>
      )}
      {notice && <DictionaryNotice message={notice} onDismiss={dismissNotice} />}

      {!notebook && editing && (
        <WordDialog title="编辑词条" term={editing.term} saving={saving} error="" onClose={closeEditor}>
          {editor}
        </WordDialog>
      )}
      {leaveDialog}

      {removing && (
        <WordDialog title="移出单词本？" term={removing.term} saving={saving} error={error} onClose={() => setRemoving(null)}>
          <p>将从「{books.find((book) => book.id === (removing.book_id ?? "default"))?.name ?? "默认单词本"}」中删除此词条，释义、原句、笔记与学习状态会一起删除，无法撤销。</p>
          {removing.notes && <p className="word-dialog-note">我的笔记　{removing.notes}</p>}
          <footer>
            <button className="button-secondary" disabled={saving} onClick={() => setRemoving(null)}>保留</button>
            <button className="book-delete-action" disabled={saving} onClick={() => void mutate(async (store) => {
              await store.remove(removing.term_key, removing);
              setRemoving(null);
              if (!notebook && resultSource === "saved") invalidate();
              setNotice(`已将「${removing.term}」移出单词本`);
            })}>确认移出</button>
          </footer>
        </WordDialog>
      )}
      {comparison && (
        <WordDialog title="对比释义" term={comparison.entry.term} saving={saving} error={error} onClose={() => setComparison(null)}>
          <div className="word-comparison">
            <section><h3>我的释义</h3><p>{comparison.entry.definition}</p></section>
            <section><h3>{RESULT_LABELS[comparison.source]}</h3><p>{comparison.other}</p></section>
          </div>
          <p>{comparison.source === "online" ? "只替换释义，原句、笔记、所属单词本与学习状态都会保留。" : "本机缓存仅供对比。在线重查后，可选择是否更新我的释义。"}</p>
          <footer>
            <button className="button-secondary" disabled={saving} onClick={() => {
              setResult(comparison.entry.definition);
              setResultSource("saved");
              setCopiedResult(false);
              setComparison(null);
            }}>保留我的释义</button>
            {comparison.source === "online" ? (
              <button className="button-primary" disabled={saving} onClick={() => void mutate(async (store) => {
                await store.updateDefinition(comparison.entry, comparison.other);
                setComparison(null);
                setResultSource("saved");
                setNotice("已更新单词本中的释义");
              })}>确认更新释义</button>
            ) : (
              <button className="button-primary" onClick={() => { setComparison(null); void lookup(undefined, true); }}>在线重查</button>
            )}
          </footer>
        </WordDialog>
      )}

      {(creatingBook || renamingBook) && (
        <BookNameDialog
          initialName={renamingBook?.name}
          onClose={() => { setCreatingBook(false); setRenamingBook(null); }}
          onSave={async (name) => {
            if (!repo) throw new Error("数据库尚未就绪");
            setError("");
            if (renamingBook) await repo.renameBook(renamingBook.id, name);
            else {
              const id = await repo.createBook(name);
              setBookId(id);
              if (savedEntry) {
                try {
                  await repo.save({ ...savedEntry, book_id: id }, savedEntry);
                  setNotice(`已新建并移至「${name.trim()}」`);
                } catch (e) {
                  // The book itself already exists. Do not prompt to create it again.
                  if (e instanceof WordConflict) syncConflict(e);
                  setError(`「${name.trim()}」已创建，但词条未能移入。${e instanceof WordConflict ? e.message : "请重试移动词条。"}`);
                }
              }
            }
            await refreshAfterWrite(repo);
            setCreatingBook(false);
            setRenamingBook(null);
          }}
        />
      )}

      {!notebook ? (
        <div className="dictionary-studio">
          <section className="dictionary-omnibar">
            {!embedded && config?.configured === false && engine === "ai" && (
              <div className="translation-language-hint">
                <span>已有释义可离线查看。</span>
                <button type="button" className="dictionary-clear" onClick={() => switchEngine("fast")}>使用有道极速词典</button>
              </div>
            )}
            {embedded && <p className="dictionary-engine-hint">{engine === "fast" ? "极速词典 · 有道" : "AI 词典 · 使用当前配置"}</p>}
            <label htmlFor="lookup-term" className="sr-only">单词、短语或缩写</label>
            <div className="dictionary-omnibar-row">
              <div className="dictionary-search-field">
                <Search size={17} aria-hidden="true" />
                <input
                  id="lookup-term"
                  value={term}
                  maxLength={120}
                  onChange={(e) => { invalidate(); setTerm(e.target.value); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && !busy && term.trim()) void lookup(); }}
                  placeholder="输入单词、短语或缩写"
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
                  {context.trim() && <span className="dictionary-context-badge filled">已填写</span>}
                </summary>
                <label htmlFor="lookup-context">原句（可选）</label>
                <textarea
                  id="lookup-context"
                  value={context}
                  maxLength={2000}
                  onChange={(e) => { invalidate(); setContext(e.target.value); }}
                  placeholder={engine === "fast" ? "仅随收藏保存在本机，极速词典不使用原句" : "粘贴含有这个词的原句，帮助 AI 判断语境"}
                />
              </details>

              {(recentTerms.length > 0 || cache.size > 0) && (
                <div className="dictionary-recent-inline" aria-label="最近查词">
                  {recentTerms.length > 0 && <span className="dictionary-recent-label">最近</span>}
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
                    disabled={busy}
                    onClick={clearHistory}
                  >
                    清空历史与缓存
                  </button>
                </div>
              )}
            </div>
          </section>

          <article className="dictionary-result" aria-busy={busy}>
            {headingTerm && <header className="dictionary-result-header">
              <div className="dictionary-headword-block">
                <div className="dictionary-headword-top">
                  <h2>{headingTerm}</h2>
                  <button
                    type="button"
                    className="dictionary-speak-btn"
                    aria-label="朗读发音"
                    title="朗读发音"
                    onClick={() => speakTerm(headingTerm)}
                  >
                    <Volume2 aria-hidden="true" size={16} />
                  </button>
                  {resultSource && result && <span className={`dictionary-cache-tag ${resultSource}`}>{RESULT_LABELS[resultSource]}</span>}
                </div>
                {displayedResult.phonetics ? (
                  <p className="dictionary-phonetics" aria-label="音标">{displayedResult.phonetics}</p>
                ) : null}
              </div>

              {result && (
                <div className="dictionary-toolbar">
                  {(resultSource === "saved" || resultSource === "cache") && (
                    <button
                      type="button"
                      className="dictionary-action-btn"
                      title={engine === "fast" ? "重新查询有道词典" : "重新调用 AI 生成释义"}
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
                      title={savedBookName || targetBook?.name}
                      disabled={saving || !repo || !!note.draft}
                      value={savedEntry ? (savedEntry.book_id ?? "default") : bookId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setBookId(nextId);
                        if (savedEntry) {
                          const targetName = books.find((b) => b.id === nextId)?.name ?? "默认单词本";
                          void mutate(async (store) => {
                            await store.save({ ...savedEntry, book_id: nextId }, savedEntry);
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
                      disabled={saving || !repo}
                      onClick={() => setCreatingBook(true)}
                    >
                      <Plus aria-hidden="true" size={14} />
                    </button>
                    {savedEntry ? (
                      <button
                        type="button"
                        className="vocab-collect-btn is-saved"
                        disabled={saving}
                        onClick={() => setNotice(`已收藏于「${savedBookName}」，可在下方补充笔记或编辑词条`)}
                      >
                        <Check aria-hidden="true" size={14} />已收藏
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="vocab-collect-btn"
                        disabled={!resultSource || busy || !repo || !targetBook || saving}
                        onClick={() => void mutate(async (store) => {
                          if (!targetBook) return;
                          const added = await store.add(term, result, context, targetBook.id);
                          setNotice(added ? `已收藏到单词本「${targetBook.name}」` : "已收录此词，旧释义未覆盖，可在单词本编辑补充语境");
                        })}
                      >
                        <Bookmark aria-hidden="true" size={14} />收藏到单词本
                      </button>
                    )}
                  </div>
                </div>
              )}
            </header>}

            {result || noteEntry ? (
              <div className="dictionary-result-body" data-source={resultSource ?? undefined}>
                {result && <TranslationResult text={displayedResult.body} busy={busy} dictionary />}
                {resultSource === "saved" && savedEntry?.context && <p className="dictionary-original">{savedEntry.context}</p>}
                {noteEntry && <div data-quick-note="" data-unsaved={!!note.draft || undefined} data-autosave={note.saving || undefined}>
                  <div className="dictionary-saved-strip">
                    <label htmlFor="dictionary-note">{!result && noteEntry.term + " · "}我的笔记</label>
                    <textarea id="dictionary-note" key={noteEntry.term_key} ref={quickNoteInput}
                      className="dictionary-quick-note" rows={noteEntry.notes.includes("\n") ? 3 : 1}
                      aria-label="快速备注" placeholder="补充一句记忆备注，回车或移开焦点自动保存"
                      value={note.draft?.value ?? noteEntry.notes} disabled={saving}
                      onChange={(event) => { setNotice(""); note.change(noteEntry, event.currentTarget.value); }}
                      onBlur={() => { if (!note.failed) void note.save(); }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          if (note.failed) void note.save();
                          event.currentTarget.blur();
                        }
                      }} />
                    {note.saving && <small role="status">保存中…</small>}
                  </div>
                  {note.failed && <div className="dictionary-word-actions" ref={noteActions}>
                    {note.conflict ? <div className="dictionary-conflict">
                      <p className="translation-error" role="alert">{note.conflict.current
                        ? "备注未保存，已有新备注。请核对后继续编辑。"
                        : "词条已移出单词本，备注未保存。请复制后再放弃修改。"}</p>
                      {note.conflict.current && <p>最新备注　{note.conflict.current.notes || "（空）"}</p>}
                    </div> : <span className="translation-error" role="alert">备注未保存，内容仍在。请重试。</span>}
                    <button type="button" className="dictionary-saved-remove" onClick={() => void note.discard()}>放弃修改</button>
                    {note.conflict
                      ? note.conflict.current
                        ? <button type="button" className="button-secondary" onClick={() => {
                          note.resume();
                          quickNoteInput.current?.focus();
                        }}>保留草稿继续编辑</button>
                        : <CopyWordDraft value={note.draft?.value ?? ""} />
                      : <button type="button" className="button-secondary" onClick={() => void note.save()}>重试保存</button>}
                  </div>}
                </div>}
                {savedEntry && resultSource && <>
                  <footer className="dictionary-word-actions">
                    {alternative && <div className="dictionary-compare-hint">
                      <span>{RESULT_LABELS[alternative.source]}与我的释义不同</span>
                      <button type="button" disabled={saving || !!note.draft} className="dictionary-saved-action"
                        onClick={() => { setError(""); setComparison(alternative); }}>对比释义</button>
                    </div>}
                    <button type="button" className="dictionary-saved-remove" disabled={saving || !!note.draft} onClick={() => removeWord(savedEntry)}>移出单词本…</button>
                    <button type="button" className="button-secondary" disabled={saving || !!note.draft} onClick={() => editWord(savedEntry)}>编辑词条</button>
                  </footer>
                </>}
              </div>
            ) : (
              <div className="dictionary-empty">
                <img src="/tool-art/dictionary.svg" alt="" width={72} height={72} />
                {busy && <p role="status">正在查词{lookupElapsed > 0 ? `（已等待 ${lookupElapsed} 秒）` : "…"}</p>}
                {busy && lookupElapsed >= 3 && engine === "ai" && <span>停止查词后可切换到有道极速词典。</span>}
              </div>
            )}
          </article>

          <div className="translation-privacy dictionary-storage">
            <span>{engine === "fast" ? "仅向有道发送查询词。" : "在线查词会将查询词、原句和翻译背景发给 AI 服务商。"}</span>
            <details className="data-disclosure">
              <summary>本机记录<ChevronDown aria-hidden="true" size={15} /></summary>
              <p>保留最近 8 个查询词和 30 条释义，可随时清除。</p>
            </details>
          </div>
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
                lastOpenedId={lastOpenedId}
                ready={!!repo}
                onOpen={openBook}
                onCreate={() => setCreatingBook(true)}
              />
            </>
          ) : (
            <>
              <button className="dictionary-clear wordbook-back" onClick={() => requestLeave(() => openBook("shelf"))}>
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
                      onClick={() => requestLeave(() => { setEditing(null); setError(""); setRemovingBook(currentBook); })}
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
                    openBook("default");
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
                  <option value="learning">待复习</option>
                  <option value="mastered">已掌握</option>
                </select>
                {visible.length > 0 && (
                  <>
                    <button
                      type="button"
                      className={maskMeanings ? "button-secondary vocabulary-expand-toggle active" : "button-secondary vocabulary-expand-toggle"}
                      onClick={() => { setMaskMeanings((v) => !v); setExpandAll(false); setRevealedKeys(new Set()); }}
                    >
                      {maskMeanings ? <Eye aria-hidden="true" size={14} /> : <EyeOff aria-hidden="true" size={14} />}
                      {maskMeanings ? "显示释义" : "遮住自测"}
                    </button>
                    <button
                      type="button"
                      className="button-secondary vocabulary-expand-toggle"
                      onClick={() => { setMaskMeanings(false); setExpandAll((value) => !value); }}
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
                  {query || filter !== "all"
                    ? <button className="button-secondary" onClick={() => { setQuery(""); setFilter("all"); }}>清除筛选</button>
                    : <Link to="/tools/dictionary">去查词，收藏你的第一个词 →</Link>}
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
                        {books.find((book) => book.id === (entry.book_id ?? "default"))?.name} · {entry.mastered ? "已掌握" : "待复习"}
                      </span>
                    </header>

                    {editing?.term_key === entry.term_key ? editor : (
                      <>
                        {gloss && !maskMeanings && <p className="vocabulary-gloss-preview">{gloss}</p>}
                        {gloss && maskMeanings && (
                          <button
                            type="button"
                            className="vocabulary-gloss-preview vocabulary-reveal"
                            aria-pressed={!isMasked}
                            onClick={() => setRevealedKeys((current) => {
                              const next = new Set(current);
                              if (next.has(entry.term_key)) next.delete(entry.term_key);
                              else next.add(entry.term_key);
                              return next;
                            })}
                          >
                            {isMasked ? "查看释义" : gloss}
                          </button>
                        )}
                        <details
                          className="vocabulary-details"
                          key={`${entry.term_key}-${expandAll}-${isMasked}`}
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
                            onClick={() => void mutate((store) => store.save({ ...entry, mastered: entry.mastered ? 0 : 1 }, entry))}
                          >
                            {entry.mastered ? "已掌握 · 改为待复习" : "标记已掌握"}
                          </button>
                          <button className="button-secondary" disabled={saving} onClick={() => editWord(entry)}>编辑</button>
                          <button className="dictionary-saved-remove" disabled={saving} onClick={() => removeWord(entry)}>移出单词本…</button>
                        </div>
                      </>
                    )}
                  </article>
                );
              })}
            </>
          )}
          <details className="data-disclosure translation-privacy">
            <summary>存储与备份<ChevronDown aria-hidden="true" size={15} /></summary>
            <p>单词本保存在本机，随数据库备份。浏览、编辑和收藏无需联网。</p>
          </details>
        </>
      )}
    </section>
  );
}
