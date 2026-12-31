import { shortcut } from "../../shared/shortcut";
import { tip } from "../guide/tips";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkPlus,
  ExternalLink,
  Boxes,
  ChevronDown,
  Copy,
  FolderInput,
  BookOpen,
  Rss,
  SlidersHorizontal,
  Check,
  ChevronRight,
  Inbox,
  MessageSquareText,
  Plus,
  RefreshCw,
  Search,
  Smile,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { allowDraftNavigation, hasDraft } from "../../app/useDraftGuard";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { getAiServiceConfig } from "../../shared/aiService";
import { addLocalDays, formatLocalDate, localDateKey, parseLocalDate } from "../../shared/date";
import { openExternalUrl } from "../../shared/openExternal";
import { LocalBookmarkIcon } from "../bookmarks/BookmarkIcon";
import { useBookmarksStore } from "../bookmarks/BookmarksContext";
import type { HomeStore, RecentItem } from "./HomeRepository";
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
import { UNREAD_KEY } from "../papers/paperStorage";
import { PaperTracker } from "../papers/PaperTracker";
import { HomeLayout, PinnedTools } from "./HomeLayout";
import { HomeResetSummary } from "../resetAlerts/ResetAlerts";
import { EmojiPicker } from "../status/EmojiPicker";
import { useDailyStatus } from "./useDailyStatus";

const NEWS_STORE_LIMIT = 8;
const AI_INPUT_LIMIT = 12;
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

const HOME_OPTIONS = "fangcun:home:options";
const defaults = { news: false, status: false, auto: false, ai: false, resets: true, pinned: true };

function unreadCount() {
  try { return Number(localStorage.getItem(UNREAD_KEY)) || 0; }
  catch { return 0; }
}

function readOptions(): typeof defaults {
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_OPTIONS) ?? "{}");
    return { news: saved.news === true, status: saved.status === true, auto: saved.auto === true, ai: saved.ai === true, resets: saved.resets !== false, pinned: saved.pinned !== false };
  } catch { return defaults; }
}

function formatRecentDate(value: string, today: string) {
  const parsed = new Date(value);
  if (localDateKey(parsed) === today) return parsed.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(parsed);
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

export function HomePage({ repository }: { repository: HomeStore }) {
  const daily = useDailyStatus();
  const { today, statusDirty, savingStatus } = daily;
  const { emoji: statusEmoji, words: statusWords, message: statusMessage } = daily.status;
  const date = parseLocalDate(today);
  const bookmarksRepository = useBookmarksStore();
  const [options, setOptions] = useState(readOptions);
  const [unread, setUnread] = useState(unreadCount);
  // Mount on first use, then preserve the editor and any active search across tab switches.
  const [papersOpen, setPapersOpen] = useState<boolean | null>(null);
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash !== "#papers") return;
    setPapersOpen(true);
    const frame = requestAnimationFrame(() => {
      document.getElementById("home-papers-title")?.focus({ preventScroll: true });
      document.getElementById("home-secondary")?.scrollIntoView?.({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, key]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [actionNote, setActionNote] = useState("");
  const quickRef = useRef<HTMLDivElement>(null);
  const newsRepository = useNewsStore();
  const { preference: browserPreference } = useBrowserPreference();
  const navigate = useNavigate();
  const openPage = async (destination: string) => {
    if (!hasDraft() || await allowDraftNavigation()) navigate(destination);
  };
  const firstQuickActionRef = useRef<HTMLButtonElement>(null);
  const statusSectionRef = useRef<HTMLElement>(null);
  const newsInFlightRef = useRef<Promise<void> | null>(null);
  const newsRunIdRef = useRef(0);

  const [recentItems, setRecentItems] = useState<RecentItem[]>([]);
  const [counts, setCounts] = useState({ unfiled: 0, untagged: 0 });
  const [existingUrls, setExistingUrls] = useState<string[]>([]);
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

  const [pickerSide, setPickerSide] = useState<"above" | "below" | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [recent, pending] = await Promise.all([repository.recent(), repository.counts()]);
      setRecentItems(recent);
      setCounts(pending);
    } catch {
      setError("首页内容暂时无法读取");
    } finally {
      setLoading(false);
    }
  }, [repository]);

  const loadNews = useCallback((force: boolean): Promise<void> => {
    if (!force && newsInFlightRef.current) {
      return newsInFlightRef.current;
    }
    const runId = ++newsRunIdRef.current;
    const isStale = () => runId !== newsRunIdRef.current;
    const run = (async () => {
      try {
        const aiConfigured = options.ai && await getAiServiceConfig()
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
            if (!options.auto || !aiConfigured || (alreadyAiSummarized && !hasDuplicates)) {
              setNewsNote(alreadyAiSummarized ? "AI 摘要" : "今日缓存");
              return;
            }
            setNewsNote("正在由 AI 提炼中文要点…");
          } else if (aiConfigured && readAiSummarizedDate() === today) {
            setNews([]);
            setNewsStatus("ready");
            setNewsNote("本次没有符合条件的进展");
            return;
          } else if (!options.auto) {
            setNews([]);
            setNewsStatus("ready");
            setNewsNote("");
            return;
          }
        }
        const fetched = await fetchNewsFeeds(DEFAULT_NEWS_SOURCES);
        if (isStale()) return;
        const candidates = curateCandidates(fetched, DEFAULT_NEWS_SOURCES, {
          maxPerTopic: 8,
          maxPerSource: 2,
          limit: AI_INPUT_LIMIT,
        });
        if (candidates.length === 0) throw new Error("没有可用的新闻");

        // Keep cached articles on screen until AI selection finishes.
        const initialDrafts = toDrafts(candidates, NEWS_STORE_LIMIT, 2);
        if (!aiConfigured) {
          const fetchedAt = new Date().toISOString();
          setNews(initialDrafts.map((draft, index) => ({
            id: `draft-${index}-${draft.link}`,
            ...draft,
            fetchedDate: today,
            createdAt: fetchedAt,
          })));
          setNewsStatus("ready");
        }

        let drafts = initialDrafts;
        let note = "";
        let aiSelected = false;
        if (aiConfigured) {
          setSummarizing(true);
          try {
            setNewsNote("正在由 AI 提炼中文要点…");
            const summaries = await summarizeNewsItems(
              candidates,
              NEWS_TOPICS,
              NEWS_STORE_LIMIT,
            );
            if (isStale()) return;
            const aiDrafts = selectNewsItems(candidates, summaries, NEWS_STORE_LIMIT);
            if (summaries.length && !aiDrafts.length) throw new Error("无法匹配原文");
            drafts = aiDrafts;
            aiSelected = true;
            note = drafts.length ? "AI 摘要" : "本次没有符合条件的进展";
          } catch {
            if (isStale()) return;
            drafts = initialDrafts;
            note = "AI 摘要暂不可用，当前显示原始导语";
          } finally {
            if (!isStale()) setSummarizing(false);
          }
        }

        await newsRepository.replaceNews(today, drafts);
        writeAiSummarizedDate(aiSelected ? today : null);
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
  }, [newsRepository, today, options.auto, options.ai]);

  useEffect(() => { void load(); }, [load]);
  const refreshRecent = useCallback(async () => {
    try {
      const [recent, pending] = await Promise.all([repository.recent(), repository.counts()]);
      setRecentItems(recent);
      setCounts(pending);
    } catch {
      setActionNote("书签已保存，最近更改暂时无法刷新");
    }
  }, [repository]);

  useEffect(() => {
    if (!options.news) return;
    setSummarizing(false);
    setRefreshing(false);
    void loadNews(false);
    return () => {
      newsRunIdRef.current++;
      newsInFlightRef.current = null;
    };
  }, [loadNews, options.news]);

  useEffect(() => {
    if (!options.news || !news.length) return;
    let active = true;
    void repository.savedUrls(news.map((item) => safeNormalizedUrl(item.link)))
      .then((urls) => { if (active) setExistingUrls(urls); })
      .catch(() => { if (active) setNewsLinkError("无法检查书签收藏状态"); });
    return () => { active = false; };
  }, [repository, news, options.news]);

  const reveal = (id: string) => {
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: "nearest" }));
  };

  const toggleOption = (key: keyof typeof options) => {
    const next = { ...options, [key]: !options[key] };
    setOptions(next);
    if (!customize && next[key] && (key === "news" || key === "status")) reveal("home-secondary");
    try { localStorage.setItem(HOME_OPTIONS, JSON.stringify(next)); }
    catch { setActionNote("无法保存首页偏好，本次设置仅在当前页面有效"); }
  };

  useEffect(() => {
    const showQuick = () => setQuickOpen(true);
    window.addEventListener("fangcun:quick-add", showQuick);
    return () => {
      window.removeEventListener("fangcun:quick-add", showQuick);
    };
  }, []);

  useEffect(() => {
    if (!quickOpen) return;
    const closeQuick = (event: MouseEvent) => {
      if (!quickRef.current?.contains(event.target as Node)) setQuickOpen(false);
    };
    document.addEventListener("mousedown", closeQuick);
    return () => {
      document.removeEventListener("mousedown", closeQuick);
    };
  }, [quickOpen]);

  useEffect(() => {
    if (quickOpen) firstQuickActionRef.current?.focus();
  }, [quickOpen]);

  useEffect(() => {
    if (!pickerSide) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (statusSectionRef.current && !statusSectionRef.current.contains(event.target as Node)) {
        setPickerSide(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickerSide(null);
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [pickerSide]);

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

  const savedUrlSet = useMemo(() => new Set([...existingUrls, ...sessionSavedUrls]), [existingUrls, sessionSavedUrls]);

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
      await refreshRecent();
    } catch {
      setNewsLinkError("无法存入书签，请稍后重试");
    } finally {
      setSavingNewsId(null);
    }
  }, [bookmarksRepository, refreshRecent, savedUrlSet, savingNewsId]);

  const visibleNews = useMemo(() => {
    if (activeTopic === "全部") {
      return interleaveNewsByTopic(news, NEWS_STORE_LIMIT);
    }
    return news.filter((item) => normalizeTopic(item.topic) === activeTopic);
  }, [activeTopic, news]);

  const empty = !loading && !error && recentItems.length === 0;
  useEffect(() => {
    if (!actionNote) return;
    const timer = window.setTimeout(() => setActionNote(""), 3000);
    return () => window.clearTimeout(timer);
  }, [actionNote]);

  const actOnRecent = async (item: RecentItem) => {
    setActionNote("");
    try {
      if (item.kind === "bookmark") await openExternalUrl(item.action, browserPreference);
      if (item.kind === "skill") await openPage("/skills/" + encodeURIComponent(item.id));
      if (item.kind === "prompt") {
        await navigator.clipboard.writeText(item.action);
        setActionNote("已复制提示词正文");
      }
    } catch { setActionNote("操作失败，请重试"); }
  };

  const recent = (
    <>
      {error && <div role="alert" className="inline-error">{error}<button onClick={() => void load()}>重新读取</button></div>}
      {loading && <div className="home-loading" aria-label="正在整理首页"><span /><span /><span /></div>}
      {empty && <section className="home-welcome">
        <h2>添加资料</h2>
        <div>
          <Link to="/bookmarks?new=1"><Bookmark size={21} />添加书签</Link>
          <Link to="/bookmarks?import=1"><FolderInput size={21} />导入浏览器书签</Link>
          <Link to="/prompts?new=1"><MessageSquareText size={21} />写一条提示词</Link>
          <Link to="/skills?import=1"><Boxes size={21} />导入技能</Link>
        </div>
      </section>}
      {!empty && !loading && !error && (
        <section className="home-recent-section" aria-labelledby="home-recent-title">
          <header className="home-section-heading">
            <h2 id="home-recent-title">最近更改</h2>
            <nav className="home-inbox-section" aria-label="待整理">
              <Link to="/bookmarks?unfiled=1"><Inbox size={16} />{counts.unfiled} 条未归档书签</Link>
              <Link to="/prompts?untagged=1"><MessageSquareText size={16} />{counts.untagged} 条未标记提示词</Link>
            </nav>
          </header>
          <div className="home-recent-list">
            {recentItems.map((item) => {
              const ItemIcon = item.kind === "bookmark" ? Bookmark : item.kind === "prompt" ? MessageSquareText : Boxes;
              const id = encodeURIComponent(item.id);
              const action = item.kind === "bookmark" ? "打开网页" : item.kind === "prompt" ? "复制" : "查看技能";
              const href = item.kind === "bookmark" ? "/bookmarks?edit=" + id : item.kind === "prompt" ? "/prompts?open=" + id : "/skills/" + id;
              return (
                <div className="home-recent-item" key={item.kind + id}>
                  <Link to={href} title={item.detail ? item.title + " · " + item.detail : item.title}>
                    <span className={"home-recent-icon " + item.kind}>
                      {item.kind === "bookmark"
                        ? <LocalBookmarkIcon url={item.action} src={item.faviconUrl ?? null} size={20} fallback={<Bookmark size={17} />} />
                        : <ItemIcon size={17} />}
                    </span>
                    <strong>{item.title}</strong>
                    <time dateTime={item.updatedAt} title={new Date(item.updatedAt).toLocaleString("zh-CN")}>{formatRecentDate(item.updatedAt, today)}</time>
                  </Link>
                  <button type="button" onClick={() => void actOnRecent(item)}
                    title={action} aria-label={action + " " + item.title}>
                    {item.kind === "bookmark" ? <ExternalLink size={17} /> : item.kind === "prompt" ? <Copy size={17} /> : <ChevronRight size={18} />}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
  const panels = (
      <div className="home-secondary-row" id="home-secondary">
        <div className="home-extras">
          <button id="home-news-title" {...tip("news")} aria-expanded={options.news && !papersOpen} onClick={() => {
            if (papersOpen) setPapersOpen(false);
            if (!papersOpen || !options.news) toggleOption("news");
          }}><Rss size={15} />每日简报</button>
          <button id="home-papers-title" {...tip("papers")} aria-label="论文追踪" aria-expanded={!!papersOpen} onClick={() => {
            setPapersOpen(!papersOpen);
            if (!papersOpen) requestAnimationFrame(() => document.getElementById("home-secondary")?.scrollIntoView?.({ block: "start" }));
          }}><BookOpen size={15} />论文追踪{unread > 0 && <span className="paper-badge">{unread > 99 ? "99+" : unread}</span>}</button>
          <button id="home-status-title" aria-expanded={options.status} onClick={() => toggleOption("status")}><Smile size={15} />今日状态</button>
        </div>
        {options.status && (
          <section ref={statusSectionRef} id="home-status" className="home-status-section" aria-labelledby="home-status-title">
            <div className="home-status-main">
              <button
                type="button"
                className="home-status-emoji"
                aria-expanded={!!pickerSide}
                aria-label={statusEmoji ? `更换今日状态表情，当前是 ${statusEmoji}` : "选择今日状态表情"}
                onClick={(event) => {
                  daily.onFocus();
                  const above = event.currentTarget.getBoundingClientRect().top > window.innerHeight / 2;
                  setPickerSide(pickerSide ? null : above ? "above" : "below");
                }}
              >
                {statusEmoji || <Smile aria-hidden="true" size={18} />}
              </button>
              <div className="home-status-copy">
                <input
                  className="home-status-words"
                  value={statusWords}
                  maxLength={STATUS_WORDS_MAX}
                  placeholder={statusEmoji ? "今天在做什么？" : "先选表情，再写今日状态"}
                  aria-label="今日状态描述"
                  onFocus={daily.onFocus}
                  onChange={(event) => daily.editWords(event.target.value)}
                  onBlur={daily.onBlur}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
                  }}
                />
                {statusMessage && <span role="status" className="home-status-message">{statusMessage}</span>}
              </div>
            </div>
            <div className="home-status-presets" aria-label="快捷状态">
              {STATUS_PRESETS.map((preset) => {
                const isActive = statusWords.trim() === preset.words;
                return (
                  <button
                    key={preset.words}
                    type="button"
                    aria-pressed={isActive}
                    className={isActive ? "home-status-preset active" : "home-status-preset"}
                    onClick={() => {
                      daily.choosePreset(preset, PRESET_EMOJIS);
                      setPickerSide(null);
                    }}
                  >
                    <span aria-hidden="true">{preset.emoji}</span>
                    <span>{preset.words}</span>
                  </button>
                );
              })}
            </div>
            {daily.failedRead && (
              <div className="home-status-draft" role="alert">
                <span>今日状态读取失败</span>
                {daily.hasPendingLocalEdits && (
                  <span>{daily.hasQueuedLocalSave ? "已保留当前操作，重新读取后自动合并保存" : "已保留当前输入，重新读取后合并"}</span>
                )}
                <button type="button" className="home-status-preset" onClick={daily.retryRead}>重新读取</button>
              </div>
            )}
            {daily.previous.map(([date, draft]) => {
              const summary = [draft.emoji, draft.words].filter(Boolean).join(" ");
              return (
                <div key={date} className="home-status-draft">
                  <span role="status">
                    {date} · {summary ? `${summary} · ` : ""}{draft.pending
                      ? "正在保存"
                      : draft.load === "error"
                        ? "读取失败，重试后保存"
                        : draft.load === "loading"
                          ? "正在读取"
                          : draft.message || "未保存"}
                  </span>
                  {!draft.pending && draft.load !== "loading" && (draft.load === "error" ? (
                    <button type="button" className="home-status-preset"
                      onClick={() => daily.retryDate(date)}>
                      重新读取并保存到 {date}
                    </button>
                  ) : draft.emoji ? (
                    <button type="button" className="home-status-preset"
                      onClick={() => daily.save(date, draft.emoji, draft.words)}>
                      保存到 {date}
                    </button>
                  ) : (
                    <details>
                      <summary>选表情并保存到 {date}</summary>
                      <EmojiPicker actionLabel={`保存到 ${date}`}
                        onSelect={(emoji) => daily.save(date, emoji, draft.words)} />
                    </details>
                  ))}
                </div>
              );
            })}
            {pickerSide && (
              <div className={`home-status-picker ${pickerSide}`}>
                <EmojiPicker
                  actionLabel="设为今日状态"
                  onSelect={(value) => {
                    daily.chooseEmoji(value);
                    setPickerSide(null);
                  }}
                />
              </div>
            )}
          </section>
        )}
        {papersOpen !== null && (
          <section hidden={!papersOpen} aria-labelledby="home-papers-title">
            <PaperTracker shown={!!papersOpen} repository={repository} onSaved={refreshRecent} onUnreadChange={setUnread} />
          </section>
        )}
        {options.news && !papersOpen && (
          <aside id="home-news" className="home-news-section" aria-labelledby="home-news-title">
            <header className="home-news-heading">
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
              {(newsLinkError || newsNote) && (
                <p role="status" className={summarizing && !newsLinkError ? "home-news-note summarizing" : "home-news-note"}>
                  {newsLinkError || newsNote}
                </p>
              )}
              <button
                type="button"
                className="home-news-refresh"
                onClick={() => void refreshNews()}
                disabled={refreshing}
                aria-label="刷新新闻"
                title="刷新新闻"
              >
                <RefreshCw aria-hidden="true" size={16} className={refreshing ? "spinning" : undefined} />
              </button>
            </header>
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
              {newsStatus === "ready" && news.length === 0 && !newsNote && (
                <p className="home-empty">{options.auto ? "今天还没有新闻。" : "刷新后联网获取今日简报。"}</p>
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
                          {activeTopic === "全部" && (
                            <span className={`home-news-topic-badge ${topicToneClass(topic)}`}>{topic}</span>
                          )}
                          <span className="home-news-meta">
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
                          {alreadySaved ? <Check aria-hidden="true" size={16} /> : <BookmarkPlus aria-hidden="true" size={16} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        )}
      </div>
  );

  return (
    <section className="home-page" data-unsaved={statusDirty || savingStatus || undefined}
      data-save-pending={savingStatus || undefined}>
      <header className="home-header">
        <div className="home-date">
        <h1 aria-label={`首页，${formatLocalDate(today)}`}>
          <time dateTime={today} title={formatLocalDate(today)}>
            {date.getMonth() + 1}月{date.getDate()}日
            <span>{date.toLocaleDateString("zh-CN", { weekday: "long" })}</span>
          </time>
        </h1>
        <button type="button" className="home-layout-button" aria-expanded={customize}
          aria-controls={customize ? "home-options" : undefined} onClick={() => setCustomize(!customize)}>
          <SlidersHorizontal size={15} aria-hidden="true" />{customize ? "完成布局" : "自定义首页"}
        </button>
        </div>
        <div className="home-actions">
          <button type="button" className="home-search-trigger" {...tip("search")} onClick={() => window.dispatchEvent(new CustomEvent("fangcun:open-search"))}>
            <Search size={17} /><span>搜索资料、工具和设置</span><kbd>{shortcut("K")}</kbd>
          </button>
          <div className="home-quick" ref={quickRef} onKeyDown={(event) => {
            if (event.key === "Escape") {
              setQuickOpen(false);
              quickRef.current?.querySelector("button")?.focus();
            }
          }} onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setQuickOpen(false); }}>
            <button type="button" className="button-primary" {...tip("add")} aria-expanded={quickOpen} onClick={() => setQuickOpen(!quickOpen)}>
              <Plus size={16} />快速添加<ChevronDown size={14} />
            </button>
            {quickOpen && <div className="home-quick-actions">
              <button ref={firstQuickActionRef} onClick={() => void openPage("/bookmarks?new=1")}><Bookmark size={16} />书签</button>
              <button onClick={() => void openPage("/prompts?new=1")}><MessageSquareText size={16} />提示词</button>
              <button onClick={() => void openPage("/skills/new")}><Boxes size={16} />技能</button>
            </div>}
          </div>
        </div>
      </header>
      {actionNote && <p role="status" className="app-notice">{actionNote}</p>}
      <HomeLayout editing={customize}
        choices={<div className="home-options">
          <label><input type="checkbox" checked={options.resets} onChange={() => toggleOption("resets")} />显示额度重置提醒</label>
          <label><input type="checkbox" checked={options.pinned} onChange={() => toggleOption("pinned")} />显示工具箱中已置顶的工具</label>
          <label><input type="checkbox" checked={options.status} onChange={() => toggleOption("status")} />显示今日状态</label>
          <label><input type="checkbox" checked={options.news} onChange={() => { if (papersOpen && !options.news) setPapersOpen(false); toggleOption("news"); }} />显示每日简报</label>
          <label><input type="checkbox" disabled={!options.news} checked={options.auto} onChange={() => toggleOption("auto")} />自动联网刷新简报</label>
          <label><input type="checkbox" disabled={!options.news} checked={options.ai} onChange={() => toggleOption("ai")} />刷新时发送公开资讯给 AI 生成摘要，可能收费</label>
        </div>}
        blocks={{ resets: options.resets && <HomeResetSummary />, pinned: options.pinned && <PinnedTools />, recent, panels }}
      />
    </section>
  );
}
