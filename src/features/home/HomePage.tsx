import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronRight,
  Inbox,
  MessageSquareText,
  Plus,
  RefreshCw,
  Search,
  Smile,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { getAiServiceConfig } from "../../shared/aiService";
import { addLocalDays, formatLocalDate, localDateKey } from "../../shared/date";
import { openExternalUrl } from "../../shared/openExternal";
import { useBookmarksStore } from "../bookmarks/BookmarksContext";
import type { Bookmark as SavedBookmark } from "../bookmarks/types";
import { normalizeBookmarkUrl } from "../bookmarks/url";
import { useNewsStore } from "../news/NewsContext";
import {
  curateCandidates,
  formatNewsTime,
  interleaveNewsByTopic,
  normalizeTopic,
  selectNewsItems,
  toDrafts,
} from "../news/newsItems";
import { fetchNewsFeeds, summarizeNewsItems } from "../news/newsService";
import { DEFAULT_NEWS_SOURCES, NEWS_RETENTION_DAYS, NEWS_TOPICS, type NewsTopic } from "../news/sources";
import type { NewsItem } from "../news/types";
import { usePromptsStore } from "../prompts/PromptsContext";
import type { Prompt } from "../prompts/types";
import { EmojiPicker } from "../status/EmojiPicker";
import { useStatusStore } from "../status/StatusContext";

const NEWS_STORE_LIMIT = 12;
const NEWS_ALL_DISPLAY_LIMIT = 8;
const AI_INPUT_LIMIT = 12;
const AI_SUMMARY_LENGTH = 180;
const STATUS_WORDS_MAX = 24;
const AI_NEWS_DATE_KEY = "fangcun:news:ai-summarized-date";

type TopicFilter = "全部" | NewsTopic;

const TOPIC_TABS: readonly TopicFilter[] = ["全部", ...NEWS_TOPICS];

const STATUS_PRESETS: readonly { emoji: string; words: string }[] = [
  { emoji: "🤖", words: "调策略" },
  { emoji: "📄", words: "看论文" },
  { emoji: "💻", words: "专注开发" },
  { emoji: "🚁", words: "跑实验" },
  { emoji: "☕", words: "充电中" },
];
const PRESET_EMOJIS = new Set(STATUS_PRESETS.map((preset) => preset.emoji));

function readAiSummarizedDate(): string | null {
  try {
    return window.localStorage.getItem(AI_NEWS_DATE_KEY);
  } catch {
    return null;
  }
}

function writeAiSummarizedDate(date: string | null) {
  try {
    if (date) window.localStorage.setItem(AI_NEWS_DATE_KEY, date);
    else window.localStorage.removeItem(AI_NEWS_DATE_KEY);
  } catch { /* localStorage is optional */ }
}

function dedupeNewsItems(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.link)) return false;
    seen.add(item.link);
    return true;
  });
}

type RecentItem = {
  id: string;
  kind: "bookmark" | "prompt";
  title: string;
  detail: string;
  updatedAt: string;
};

function compactText(value: string | null | undefined, fallback: string) {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text || fallback;
}

function formatRecentDate(value: string, today: string) {
  const date = value.slice(0, 10);
  if (date === today) return "今天";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(parsed);
}

function bookmarkLocation(bookmark: SavedBookmark) {
  if (bookmark.folderName) return bookmark.folderName;
  try {
    return new URL(bookmark.url).hostname.replace(/^www\./, "");
  } catch {
    return "书签";
  }
}

function safeNormalizedUrl(url: string | null | undefined): string {
  if (typeof url !== "string") return "";
  try {
    return normalizeBookmarkUrl(url);
  } catch {
    return url.trim();
  }
}

function topicToneClass(topic: NewsTopic): string {
  if (topic === "具身智能") return "embodied";
  if (topic === "低空经济") return "low-altitude";
  return "ai";
}

export function HomePage() {
  const today = localDateKey();
  const bookmarksRepository = useBookmarksStore();
  const promptsRepository = usePromptsStore();
  const newsRepository = useNewsStore();
  const statusRepository = useStatusStore();
  const { preference: browserPreference } = useBrowserPreference();
  const navigate = useNavigate();
  const firstQuickActionRef = useRef<HTMLButtonElement>(null);
  const statusSectionRef = useRef<HTMLElement>(null);
  const newsInFlightRef = useRef<Promise<void> | null>(null);
  const newsRunIdRef = useRef(0);

  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [news, setNews] = useState<NewsItem[]>([]);
  const [activeTopic, setActiveTopic] = useState<TopicFilter>("全部");
  const [newsStatus, setNewsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [newsNote, setNewsNote] = useState("");
  const [newsLinkError, setNewsLinkError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [savingNewsId, setSavingNewsId] = useState<string | null>(null);
  const [sessionSavedUrls, setSessionSavedUrls] = useState<Set<string>>(() => new Set());

  const [statusEmoji, setStatusEmoji] = useState("");
  const [statusWords, setStatusWords] = useState("");
  const [savedStatus, setSavedStatus] = useState<{ emoji: string; words: string } | null>(null);
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [nextBookmarks, nextPrompts, nextStatus] = await Promise.all([
        bookmarksRepository.listBookmarks(),
        promptsRepository.listPrompts(),
        statusRepository.getStatus(today),
      ]);
      setBookmarks(nextBookmarks);
      setPrompts(nextPrompts);
      setStatusEmoji(nextStatus?.emoji ?? "");
      setStatusWords(nextStatus?.words ?? "");
      setSavedStatus(nextStatus ? { emoji: nextStatus.emoji, words: nextStatus.words } : null);
    } catch {
      setError("首页内容暂时无法读取");
    } finally {
      setLoading(false);
    }
  }, [bookmarksRepository, promptsRepository, statusRepository, today]);

  const loadNews = useCallback((force: boolean): Promise<void> => {
    if (!force && newsInFlightRef.current) {
      return newsInFlightRef.current;
    }
    const runId = ++newsRunIdRef.current;
    const isStale = () => runId !== newsRunIdRef.current;
    const run = (async () => {
      try {
        const aiConfigured = await getAiServiceConfig()
          .then((config) => Boolean(config?.configured))
          .catch(() => false);
        if (isStale()) return;
        if (!force) {
          const cached = await newsRepository.listNews(today);
          if (isStale()) return;
          if (cached.length > 0) {
            const uniqueCached = dedupeNewsItems(cached);
            const hasDuplicates = uniqueCached.length < cached.length;
            const alreadyAiSummarized = readAiSummarizedDate() === today;
            setNews(uniqueCached);
            setNewsStatus("ready");
            if (!aiConfigured || (alreadyAiSummarized && !hasDuplicates)) {
              setNewsNote(alreadyAiSummarized ? "摘要由已配置的 AI 整理" : "已显示今天缓存的内容");
              return;
            }
            setNewsNote("正在由 AI 提炼中文要点…");
          }
        }
        const fetched = await fetchNewsFeeds(DEFAULT_NEWS_SOURCES);
        if (isStale()) return;
        const candidates = curateCandidates(fetched, DEFAULT_NEWS_SOURCES, {
          maxPerTopic: 4,
          maxPerSource: 2,
          limit: AI_INPUT_LIMIT,
        });
        if (candidates.length === 0) throw new Error("没有可用的新闻");

        // Stage 1: render fresh RSS headlines immediately so UI never blocks on LLM latency.
        const initialDrafts = toDrafts(candidates, NEWS_STORE_LIMIT, 2);
        const fetchedAt = new Date().toISOString();
        setNews(
          initialDrafts.map((draft, index) => ({
            id: `draft-${index}-${draft.link}`,
            title: draft.title,
            link: draft.link,
            source: draft.source,
            topic: draft.topic,
            summary: draft.summary,
            publishedAt: draft.publishedAt,
            fetchedDate: today,
            createdAt: fetchedAt,
          })),
        );
        setNewsStatus("ready");

        // Stage 2: refine summaries with configured AI in place.
        let drafts = initialDrafts;
        let note = "来自公开技术与学术源";
        setSummarizing(true);
        try {
          if (aiConfigured) setNewsNote("正在由 AI 提炼中文要点…");
          const summaries = await summarizeNewsItems(
            candidates.map((item) => ({
              ...item,
              summary: item.summary ? item.summary.slice(0, AI_SUMMARY_LENGTH) : null,
            })),
            NEWS_TOPICS,
            NEWS_STORE_LIMIT,
          );
          if (isStale()) return;
          const aiDrafts = selectNewsItems(candidates, summaries, NEWS_STORE_LIMIT);
          if (aiDrafts.length === 0) throw new Error("没有可用的摘要");
          const summarizedLinks = new Set(aiDrafts.map((item) => item.link));
          drafts = [
            ...aiDrafts,
            ...initialDrafts.filter((item) => !summarizedLinks.has(item.link)),
          ].slice(0, NEWS_STORE_LIMIT);
          writeAiSummarizedDate(today);
          note = "摘要由已配置的 AI 生成";
        } catch {
          if (isStale()) return;
          drafts = initialDrafts;
          writeAiSummarizedDate(null);
          note = aiConfigured ? "AI 摘要暂不可用，当前显示原始导语" : "未使用 AI 摘要，显示原始标题";
        } finally {
          if (!isStale()) setSummarizing(false);
        }

        await newsRepository.replaceNews(today, drafts);
        await newsRepository.pruneNews(addLocalDays(today, -NEWS_RETENTION_DAYS));
        const saved = dedupeNewsItems(await newsRepository.listNews(today));
        if (isStale()) return;
        setNews(saved);
        setNewsNote(note);
        setNewsStatus("ready");
      } catch {
        if (isStale()) return;
        setSummarizing(false);
        const cached = await newsRepository.listNews(today).catch(() => [] as NewsItem[]);
        if (isStale()) return;
        if (cached.length > 0) {
          setNews(dedupeNewsItems(cached));
          setNewsNote("刷新失败，显示上次缓存的内容");
          setNewsStatus("ready");
        } else {
          setNews([]);
          setNewsStatus("error");
        }
      }
    })();

    const tracked = run.finally(() => {
      if (newsInFlightRef.current === tracked) newsInFlightRef.current = null;
    });
    newsInFlightRef.current = tracked;
    return tracked;
  }, [newsRepository, today]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadNews(false); }, [loadNews]);

  useEffect(() => {
    const focusQuickAdd = () => firstQuickActionRef.current?.focus();
    window.addEventListener("fangcun:quick-add", focusQuickAdd);
    return () => window.removeEventListener("fangcun:quick-add", focusQuickAdd);
  }, []);

  useEffect(() => {
    if (!statusPickerOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (statusSectionRef.current && !statusSectionRef.current.contains(event.target as Node)) {
        setStatusPickerOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setStatusPickerOpen(false);
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [statusPickerOpen]);

  const refreshNews = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    setNewsLinkError("");
    try {
      await loadNews(true);
    } finally {
      setRefreshing(false);
    }
  }, [loadNews, refreshing]);

  const saveStatus = useCallback(async (emoji: string, words: string) => {
    const trimmed = words.trim();
    if (!emoji) {
      setStatusMessage("先选一个表情");
      return;
    }
    if (savedStatus && savedStatus.emoji === emoji && savedStatus.words === trimmed) {
      setStatusMessage("");
      return;
    }
    setStatusMessage("");
    const previous = savedStatus;
    setSavedStatus({ emoji, words: trimmed });
    try {
      await statusRepository.saveStatus(today, emoji, trimmed);
    } catch {
      setSavedStatus(previous);
      setStatusMessage("状态没有保存，请重试");
    }
  }, [savedStatus, statusRepository, today]);

  const savedUrlSet = useMemo(() => {
    const urls = new Set<string>(sessionSavedUrls);
    for (const bookmark of bookmarks) {
      if (bookmark.normalizedUrl) urls.add(bookmark.normalizedUrl);
      const normalized = safeNormalizedUrl(bookmark.url);
      if (normalized) urls.add(normalized);
    }
    return urls;
  }, [bookmarks, sessionSavedUrls]);

  const saveNewsToBookmarks = useCallback(async (item: NewsItem) => {
    const normalized = safeNormalizedUrl(item.link);
    if (savedUrlSet.has(normalized) || savingNewsId === item.id) return;
    setSavingNewsId(item.id);
    setNewsLinkError("");
    try {
      await bookmarksRepository.createBookmark({
        url: item.link,
        title: item.title,
        description: item.summary ?? "",
        faviconUrl: "",
        folderName: "",
        tags: [normalizeTopic(item.topic)],
      });
      setSessionSavedUrls((current) => {
        const next = new Set(current);
        next.add(normalized);
        return next;
      });
      const updated = await bookmarksRepository.listBookmarks();
      setBookmarks(updated);
    } catch {
      setNewsLinkError("无法存入书签，请稍后重试");
    } finally {
      setSavingNewsId(null);
    }
  }, [bookmarksRepository, savedUrlSet, savingNewsId]);

  const recentItems = useMemo<RecentItem[]>(() => [
    ...bookmarks.map((bookmark) => ({
      id: bookmark.id,
      kind: "bookmark" as const,
      title: bookmark.title,
      detail: bookmarkLocation(bookmark),
      updatedAt: bookmark.updatedAt ?? bookmark.createdAt ?? "",
    })),
    ...prompts.map((prompt) => ({
      id: prompt.id,
      kind: "prompt" as const,
      title: prompt.title,
      detail: prompt.tags.slice(0, 2).join(" · ") || compactText(prompt.content, "提示词"),
      updatedAt: prompt.updatedAt ?? prompt.createdAt ?? "",
    })),
  ].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 6), [bookmarks, prompts]);

  const visibleNews = useMemo(() => {
    if (activeTopic === "全部") {
      return interleaveNewsByTopic(news, NEWS_ALL_DISPLAY_LIMIT);
    }
    return news.filter((item) => normalizeTopic(item.topic) === activeTopic);
  }, [activeTopic, news]);

  const openQuickAdd = (path: "/bookmarks" | "/prompts" | "/skills") => {
    navigate(path);
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("fangcun:quick-add")), 0);
  };

  const unfiledBookmarks = bookmarks.filter((bookmark) => !bookmark.folderId).length;
  const untaggedPrompts = prompts.filter((prompt) => prompt.tags.length === 0).length;

  return (
    <section className="home-page">
      <header className="home-header home-start-header">
        <div className="home-title-group">
          <h1>今天</h1>
          <span className="home-date">{formatLocalDate(today)}</span>
        </div>
        <div className="home-quick-actions" aria-label="快速添加">
          <button ref={firstQuickActionRef} type="button" onClick={() => openQuickAdd("/bookmarks")}>
            <Plus aria-hidden="true" size={14} />书签
          </button>
          <button type="button" onClick={() => openQuickAdd("/prompts")}>
            <Plus aria-hidden="true" size={14} />提示词
          </button>
          <button type="button" onClick={() => openQuickAdd("/skills")}>
            <Plus aria-hidden="true" size={14} />技能
          </button>
        </div>
      </header>

      <div className="home-command-row">
        <button
          type="button"
          className="home-search-trigger"
          onClick={() => window.dispatchEvent(new CustomEvent("fangcun:open-search"))}
        >
          <Search aria-hidden="true" size={16} />
          <span>搜索书签、提示词和技能</span>
          <kbd>⌘K</kbd>
        </button>
      </div>

      {error && (
        <div role="alert" className="inline-error">
          <span>{error}</span>
          <button onClick={() => void load()}>重新读取</button>
        </div>
      )}

      {loading ? (
        <div className="home-loading" aria-label="正在整理首页">
          <span /><span /><span /><span />
        </div>
      ) : (
        <>
          <div className="home-workbench">
            <section className="home-recent-section" aria-labelledby="home-recent-title">
              <header className="home-section-heading">
                <div>
                  <h2 id="home-recent-title">继续处理</h2>
                  <p>最近整理过的书签与提示词</p>
                </div>
              </header>
              <div className="home-recent-list">
                {recentItems.map((item) => {
                  const ItemIcon = item.kind === "bookmark" ? Bookmark : MessageSquareText;
                  return (
                    <Link
                      key={`${item.kind}-${item.id}`}
                      to={
                        item.kind === "bookmark"
                          ? `/bookmarks?edit=${encodeURIComponent(item.id)}`
                          : `/prompts?open=${encodeURIComponent(item.id)}`
                      }
                      className="home-recent-item"
                    >
                      <span className={`home-recent-icon ${item.kind}`}>
                        <ItemIcon aria-hidden="true" size={15} />
                      </span>
                      <span className="home-recent-copy">
                        <strong>{item.title}</strong>
                        <small>{item.detail}</small>
                      </span>
                      <span className="home-recent-date">{formatRecentDate(item.updatedAt, today)}</span>
                      <ChevronRight aria-hidden="true" size={15} />
                    </Link>
                  );
                })}
                {recentItems.length === 0 && (
                  <p className="home-empty">保存一个书签或提示词后，会从这里继续。</p>
                )}
              </div>
            </section>

            <aside className="home-news-section" aria-labelledby="home-news-title">
              <header className="home-section-heading">
                <div>
                  <h2 id="home-news-title">每日 AI 简报</h2>
                  <p>基模进展 · 具身智能 · 低空经济</p>
                </div>
                <button
                  type="button"
                  className="home-news-refresh"
                  onClick={() => void refreshNews()}
                  disabled={refreshing}
                  aria-label="刷新新闻"
                >
                  <RefreshCw aria-hidden="true" size={15} className={refreshing ? "spinning" : undefined} />
                </button>
              </header>

              <div className="home-news-tabs" role="tablist" aria-label="简报分类">
                {TOPIC_TABS.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={activeTopic === tab}
                    className={activeTopic === tab ? "home-news-tab active" : "home-news-tab"}
                    onClick={() => setActiveTopic(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              <div className="home-news-body">
                {newsStatus === "loading" && (
                  <div className="home-news-skeleton" aria-label="正在获取新闻">
                    <span /><span /><span /><span />
                  </div>
                )}
                {newsStatus === "error" && (
                  <p className="home-empty">
                    暂时拿不到新闻。
                    <button type="button" className="home-news-retry" onClick={() => void refreshNews()}>
                      重试
                    </button>
                  </p>
                )}
                {newsStatus === "ready" && news.length === 0 && (
                  <p className="home-empty">今天还没有新闻。</p>
                )}
                {newsStatus === "ready" && news.length > 0 && visibleNews.length === 0 && (
                  <p className="home-empty">「{activeTopic}」方向今天暂无更新。</p>
                )}
                {visibleNews.length > 0 && (
                  <ul className="home-news-list">
                    {visibleNews.map((item) => {
                      const topic = normalizeTopic(item.topic);
                      const alreadySaved = savedUrlSet.has(safeNormalizedUrl(item.link));
                      return (
                        <li key={item.id} className="home-news-row">
                          <button
                            type="button"
                            className="home-news-item"
                            onClick={() =>
                              void openExternalUrl(item.link, browserPreference).catch(() =>
                                setNewsLinkError("无法打开这个链接"),
                              )
                            }
                          >
                            <span className="home-news-meta">
                              <span className={`home-news-topic-badge ${topicToneClass(topic)}`}>{topic}</span>
                              <span>{item.source}</span>
                              {item.publishedAt && <span>{formatNewsTime(item.publishedAt, today)}</span>}
                            </span>
                            <strong>{item.title}</strong>
                            {item.summary && <span className="home-news-summary">{item.summary}</span>}
                          </button>
                          <button
                            type="button"
                            className={alreadySaved ? "home-news-bookmark-btn saved" : "home-news-bookmark-btn"}
                            aria-label={alreadySaved ? "已存入书签" : `存入书签：${item.title}`}
                            title={alreadySaved ? "已存入书签" : "一键存入书签"}
                            disabled={alreadySaved || savingNewsId === item.id}
                            onClick={() => void saveNewsToBookmarks(item)}
                          >
                            {alreadySaved ? <Check aria-hidden="true" size={14} /> : <BookmarkPlus aria-hidden="true" size={14} />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              {(newsLinkError || newsNote) && (
                <p className={summarizing && !newsLinkError ? "home-news-note summarizing" : "home-news-note"}>
                  {newsLinkError || newsNote}
                </p>
              )}
            </aside>
          </div>

          <div className="home-secondary-row">
            <section className="home-inbox-section" aria-labelledby="home-inbox-title">
              <span className="home-secondary-icon"><Inbox aria-hidden="true" size={17} /></span>
              <div>
                <h2 id="home-inbox-title">待整理</h2>
                <p>
                  {unfiledBookmarks === 0 && untaggedPrompts === 0
                    ? "收件箱已全部归档整理。"
                    : "把新收下的内容放回合适的位置。"}
                </p>
              </div>
              <div className="home-inbox-links">
                <Link to="/bookmarks" className={unfiledBookmarks > 0 ? "has-pending" : undefined}>
                  {unfiledBookmarks} 条未归档书签
                </Link>
                <Link to="/prompts" className={untaggedPrompts > 0 ? "has-pending" : undefined}>
                  {untaggedPrompts} 条未标记提示词
                </Link>
              </div>
            </section>

            <section ref={statusSectionRef} className="home-status-section" aria-labelledby="home-status-title">
              <div className="home-status-main">
                <button
                  type="button"
                  className="home-status-emoji"
                  aria-expanded={statusPickerOpen}
                  aria-label={statusEmoji ? `更换今日状态表情，当前是 ${statusEmoji}` : "选择今日状态表情"}
                  onClick={() => setStatusPickerOpen((open) => !open)}
                >
                  {statusEmoji || <Smile aria-hidden="true" size={18} />}
                </button>
                <div className="home-status-copy">
                  <div className="home-status-heading">
                    <h2 id="home-status-title">今日状态</h2>
                    {statusMessage && <span role="status" className="home-status-message">{statusMessage}</span>}
                  </div>
                  <input
                    className="home-status-words"
                    value={statusWords}
                    maxLength={STATUS_WORDS_MAX}
                    placeholder="用几个词记录今天的状态…"
                    aria-label="今日状态描述"
                    onChange={(event) => setStatusWords(event.target.value)}
                    onBlur={() => void saveStatus(statusEmoji, statusWords)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                  />
                </div>
              </div>
              <div className="home-status-presets" aria-label="快捷状态">
                {STATUS_PRESETS.map((preset) => {
                  const isActive = statusWords.trim() === preset.words;
                  return (
                    <button
                      key={preset.words}
                      type="button"
                      className={isActive ? "home-status-preset active" : "home-status-preset"}
                      onClick={() => {
                        const nextEmoji = statusEmoji && !PRESET_EMOJIS.has(statusEmoji) ? statusEmoji : preset.emoji;
                        setStatusEmoji(nextEmoji);
                        setStatusWords(preset.words);
                        setStatusPickerOpen(false);
                        void saveStatus(nextEmoji, preset.words);
                      }}
                    >
                      <span aria-hidden="true">{preset.emoji}</span>
                      <span>{preset.words}</span>
                    </button>
                  );
                })}
              </div>
              {statusPickerOpen && (
                <div className="home-status-picker">
                  <EmojiPicker
                    actionLabel="设为今日状态"
                    onSelect={(value) => {
                      setStatusEmoji(value);
                      setStatusPickerOpen(false);
                      void saveStatus(value, statusWords);
                    }}
                  />
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
