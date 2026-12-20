import { tip } from "../guide/tips";
import { FeatureGuide } from "../guide/Guide";
import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlus, BookOpen, Check, ChevronDown, ExternalLink, FileText, LoaderCircle, Pencil, Plus, RefreshCw, Sparkles } from "lucide-react";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { getAiServiceConfig } from "../../shared/aiService";
import { localDateKey } from "../../shared/date";
import { openExternalUrl } from "../../shared/openExternal";
import { useBookmarksStore } from "../bookmarks/BookmarksContext";
import { DuplicateBookmarkError } from "../bookmarks/BookmarksRepository";
import type { HomeStore } from "../home/HomeRepository";
import { compactCache, readCache, readTopics, TOPICS_KEY, writeCache } from "./paperStorage";
import { buildQuery, explainPaper, fetchPapers, latestPapers, mergeRelated, paperKey, paperUrl, rankRelated, relatedKeywords, type Explanation, type Paper, type Subscription } from "./papers";
import { TopicEditor } from "./TopicEditor";
import "./papers.css";

function loadTopics() {
  try { return readTopics(); }
  catch { return null; }
}

type TrackerProps = {
  repository: Pick<HomeStore, "savedUrls">;
  onSaved: () => void;
  onUnreadChange: (count: number) => void;
  shown: boolean;
};

export function PaperTracker(props: TrackerProps) {
  const [initial] = useState(loadTopics);
  if (!initial) return <p className="paper-panel" role="alert">无法读取订阅。本地记录已保留。</p>;
  return <PaperLibrary initial={initial} {...props} />;
}

function PaperLibrary({ initial, shown, repository, onSaved, onUnreadChange }: TrackerProps & { initial: Subscription[] }) {
  const [topics, setTopics] = useState(initial);
  const [cache, setCache] = useState(() => readCache(initial));
  const [active, setActive] = useState(initial.length === 1 ? initial[0].id : "");
  const [editing, setEditing] = useState<Subscription | "new" | null>(initial.length ? null : "new");
  const [expanded, setExpanded] = useState("");
  const [refreshing, setRefreshing] = useState("");
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [service, setService] = useState("");
  const [explaining, setExplaining] = useState("");
  const [preview, setPreview] = useState<Explanation>();
  const [explanationError, setExplanationError] = useState<{ key: string; message: string }>();
  const [saving, setSaving] = useState("");
  const [saved, setSaved] = useState<string[]>([]);
  const { preference: browser } = useBrowserPreference();
  const bookmarks = useBookmarksStore();
  const mounted = useRef(false);
  const savedCache = useRef(cache);
  const selected = topics.find((topic) => topic.id === active);
  const visible = selected ? [selected] : topics;
  const allPapers = useMemo(() => latestPapers(Object.values(cache.feeds).flatMap((feed) => feed.papers)), [cache.feeds]);
  const feed = selected && cache.feeds[selected.id];
  const papers = selected ? feed?.papers ?? [] : allPapers;
  const related = !papers.length && feed ? feed.related ?? [] : [];
  const showingRelated = related.length > 0;
  const ids = [...allPapers, ...related].map((p) => p.id).join(",");
  const failed = visible.filter((topic) => failures[topic.id]);
  const partial = visible.filter((topic) => cache.feeds[topic.id]?.partial);
  const retryable = partial.filter((topic) => !failures[topic.id]);
  const suggestions = selected ? [] : visible.filter((topic) => cache.feeds[topic.id]?.related?.length);
  const empty = !papers.length && !showingRelated;
  const searchComplete = !refreshing && !failed.length && visible.every((topic) => cache.feeds[topic.id]);
  const isRead = (paper: Paper) => cache.read.includes(paperKey(paper));
  const unread = papers.filter((p) => !isRead(p)).length;

  useEffect(() => {
    if (savedCache.current === cache) return;
    try {
      onUnreadChange(writeCache(cache));
      savedCache.current = cache;
    } catch { setError("本地空间不足，最新论文仅在当前页面可用"); }
  }, [cache, onUnreadChange]);

  useEffect(() => {
    if (!shown) return;
    let disposed = false;
    function sync() {
      void getAiServiceConfig().then((config) => {
        if (!disposed) setService(config.configured ? config.displayName || "智能服务" : "");
      }).catch(() => { if (!disposed) setService(""); });
      if (!ids) return;
      const paperIds = ids.split(",");
      void repository.savedUrls(paperIds.map((id) => paperUrl(id))).then((urls) => {
        if (disposed) return;
        const savedUrls = new Set(urls);
        setSaved(paperIds.filter((id) => savedUrls.has(paperUrl(id))));
      }).catch(() => { if (!disposed) setError("暂时无法同步书签"); });
    }
    sync();
    window.addEventListener("focus", sync);
    return () => { disposed = true; window.removeEventListener("focus", sync); };
  }, [ids, repository, shown]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const attempted = useRef(new WeakSet());
  useEffect(() => {
    if (!shown || editing || refreshing || !selected || !feed || feed.date !== localDateKey()
      || feed.partial || feed.papers.length || (feed.related && !feed.retryAt) || failures[selected.id]
      || relatedKeywords(selected.keywords) === selected.keywords || attempted.current.has(feed)) return;
    attempted.current.add(feed);
    void findRelated(selected);
  }, [shown, editing, refreshing, selected, feed, failures]);

  async function findRelated(topic: Subscription) {
    setError("");
    setRefreshing(topic.id);
    try {
      const result = await fetchPapers({ ...topic, keywords: relatedKeywords(topic.keywords) });
      const related = rankRelated(result.papers, topic);
      if (result.partial && !related.length) {
        setError("仅查到最新一期，未找到相关论文");
        return;
      }
      setCache((current) => {
        const previous = current.feeds[topic.id];
        const suggestions = result.partial ? mergeRelated(topic, related, previous.related ?? []) : related;
        return compactCache({ ...current, feeds: {
          ...current.feeds, [topic.id]: { ...previous, related: suggestions, relatedPartial: result.partial, retryAt: undefined },
        } });
      });
    } catch (cause) {
      setError(typeof cause === "string" ? cause : cause instanceof Error ? cause.message : "相关论文检索失败");
    } finally { setRefreshing(""); }
  }

  async function refresh(targets: Subscription[], reset = false) {
    setError("");
    for (const topic of targets) {
      if (!mounted.current) return;
      setRefreshing(topic.id);
      try {
        const previous = reset ? undefined : cache.feeds[topic.id];
        const results = await fetchPapers(topic, previous?.papers);
        // An empty exact search says nothing about the broader query. Keep its
        // cache until refreshed, and only run that query on the selected topic.
        if (!results.papers.length && previous?.related?.length) {
          const related = mergeRelated(topic, results.related ?? [], previous.related);
          if (related.length) results.related = related;
        }
        const retryAt = results.partial ? Date.now() + 15 * 60_000 : results.related?.length ? Date.now() : undefined;
        setCache((current) => compactCache({
          ...current, feeds: { ...current.feeds, [topic.id]: {
            date: localDateKey(), ...results, retryAt,
          } },
        }));
        setFailures((current) => ({ ...current, [topic.id]: "" }));
      } catch (cause) {
        const message = typeof cause === "string" ? cause : cause instanceof Error ? cause.message : "检索失败";
        setFailures((current) => ({ ...current, [topic.id]: message }));
      }
    }
    setRefreshing("");
  }

  useEffect(() => {
    if (!shown || refreshing || editing) return;
    const due = topics.filter((topic) => {
      const last = cache.feeds[topic.id];
      return last?.date !== localDateKey() || (last.partial && (last.retryAt ?? 0) <= Date.now());
    });
    if (!due.length) return;
    const timer = window.setTimeout(() => void refresh(due), 0);
    return () => window.clearTimeout(timer);
  }, [shown]);

  function changeTopics(next: Subscription[], before?: Subscription, after?: Subscription) {
    try { localStorage.setItem(TOPICS_KEY, JSON.stringify(next)); }
    catch { setError("未能保存本地订阅，请检查可用空间"); return; }
    const changed = !!before && (!after || buildQuery(before) !== buildQuery(after));
    if (changed) {
      setCache((current) => {
        const feeds = { ...current.feeds };
        delete feeds[before.id];
        return compactCache({ ...current, feeds });
      });
    }
    setError("");
    setTopics(next);
    setEditing(next.length ? null : "new");
    setExpanded("");
    setActive(after?.id ?? "");
    if (after) void refresh([after], changed);
  }

  async function save(paper: Paper) {
    setSaving(paper.id);
    setError("");
    try {
      const { id, title, summary } = paper;
      const url = paperUrl(id);
      if (!(await repository.savedUrls([url])).length) {
        await bookmarks.createBookmark({ url, title, description: summary, faviconUrl: "", folderName: "", tags: ["arXiv"] });
        onSaved();
      }
      setSaved((current) => [...current, id]);
    } catch (cause) {
      if (cause instanceof DuplicateBookmarkError) setSaved((current) => [...current, paper.id]);
      else setError("未能收藏论文，请重试");
    }
    finally { setSaving(""); }
  }

  async function explain(paper: Paper) {
    const key = paperKey(paper);
    setError("");
    setExplaining(key);
    setExplanationError(undefined);
    try {
      const result = await explainPaper(paper, explanationError?.key === key ? undefined : setPreview);
      setCache((current) => compactCache({ ...current, explanations: { ...current.explanations, [key]: result } }));
    } catch (cause) {
      setExplanationError({ key, message: typeof cause === "string" ? cause : "解读失败，请重试" });
    } finally { setExplaining(""); setPreview(undefined); }
  }

  function markRead(paper: Paper) {
    if (!showingRelated && !isRead(paper)) setCache((current) => ({ ...current, read: [...current.read, paperKey(paper)] }));
  }

  function togglePaper(paper: Paper) {
    const key = paperKey(paper);
    setExpanded(expanded === key ? "" : key);
    markRead(paper);
  }

  function open(paper: Paper, pdf = false) {
    void openExternalUrl(paperUrl(paper.id, pdf), browser).then(() => markRead(paper)).catch(() => setError("未能打开链接，请检查浏览器设置"));
  }

  return <div className="paper-panel" onClickCapture={(event) => {
    // Keep the visible part of the panel when a long feed shrinks to a form or empty state.
    const panel = event.currentTarget;
    const scroller = panel.closest(".app-content");
    if (!scroller) return;
    const top = Math.max(panel.getBoundingClientRect().top, scroller.getBoundingClientRect().top);
    panel.style.minHeight = Math.max(0, scroller.getBoundingClientRect().bottom - top - 24) + "px";
  }}>
    {error && <div className="paper-row paper-alert" role="alert">{error}<button onClick={() => setError("")}>知道了</button></div>}
    {shown && <FeatureGuide name="papers" />}
    {editing ? <TopicEditor key={editing === "new" ? "new" : "edit-" + editing.id}
      topics={topics} initial={editing === "new" ? undefined : editing} service={service} shown={shown}
      onCancel={() => { setEditing(null); setError(""); }}
      onRemove={(id) => changeTopics(topics.filter((topic) => topic.id !== id), topics.find((topic) => topic.id === id))}
      onSave={(topic) => changeTopics(editing === "new" ? [...topics, topic] : topics.map((t) => t.id === topic.id ? topic : t),
        editing === "new" ? undefined : editing, topic)} />
    : <>
      <div className="paper-row paper-tabs">
        <nav aria-label="论文订阅" data-tour={empty ? "paper-results" : undefined}>
          {[{ id: "", name: "全部" }, ...topics].map((topic) => <button key={topic.id} aria-pressed={topic.id === active}
            onClick={() => { setActive(topic.id); setExpanded(""); setError(""); }}>{topic.name}</button>)}
        </nav>
        {selected && <button className="icon-button" disabled={!!refreshing} title="编辑订阅" aria-label="编辑订阅"
          onClick={() => { setEditing(selected); setError(""); }}><Pencil size={16} /></button>}
        <button aria-label="刷新论文" title={selected ? "刷新当前订阅" : "刷新全部订阅"} disabled={!!refreshing}
          className="icon-button" onClick={() => void refresh(visible)}><RefreshCw size={16} className={refreshing ? "animate-spin" : ""} /></button>
        <button className="button-primary" {...tip("subscribe")} disabled={!!refreshing} onClick={() => { setError(""); setEditing("new"); }}><Plus size={15} />新建订阅</button>
      </div>
      {(!!refreshing || papers.length > 0 || showingRelated || partial.length > 0) && <div className="paper-row paper-count" role="status">
        {refreshing ? <span>正在检索 arXiv「{topics.find((t) => t.id === refreshing)?.name}」…{showingRelated && " · 相关论文"}</span>
          : showingRelated && !partial.length ? <span>近 {selected?.days} 天无精确匹配 · {feed?.relatedPartial && "最新一期 "}{related.length} 篇相关论文</span>
          : !papers.length ? <span>最新一期暂无匹配{showingRelated && ` · ${related.length} 篇相关论文`}</span>
          : <span>{partial.length ? "部分结果（最新一期与缓存） · " : selected ? `近 ${selected.days} 天 · ` : ""}{papers.length} 篇{unread > 0 && ` · ${unread} 篇未读`}</span>}
        {!refreshing && retryable.length > 0 && <button onClick={() => void refresh(retryable)}>重试完整检索</button>}
        {unread > 0 && <button onClick={() => setCache((current) => ({
          ...current, read: [...new Set([...current.read, ...papers.map(paperKey)])],
        }))}>全部标为已读</button>}
      </div>}
      {!refreshing && failed.map((topic) => <div key={topic.id} className="paper-row paper-alert" role="alert">
        <span>{topic.name} · {failures[topic.id]}{cache.feeds[topic.id]?.papers.length ? "，保留上次结果" : ""}</span>
        <button onClick={() => void refresh([topic])}>重试</button>
      </div>)}
      {empty && refreshing && <div className="home-news-skeleton" aria-label="正在查询 arXiv"><span /><span /><span /></div>}
      {empty && searchComplete && <section className="paper-empty">
        {!partial.length && <><BookOpen size={30} /><h2>{selected ? `近 ${selected.days} 天无${feed?.related ? "相关论文" : "精确匹配"}` : "这段时间暂无匹配论文"}</h2></>}
        {selected && <div className="paper-row">
          {!partial.length && !feed?.related && relatedKeywords(selected.keywords) !== selected.keywords &&
            <button className="button-primary" onClick={() => void findRelated(selected)}>查找相关论文</button>}
          <button className="button-secondary" onClick={() => setEditing(selected)}>调整检索条件</button>
        </div>}
        {suggestions.map((topic) =>
          <button key={topic.id} className="button-secondary" onClick={() => setActive(topic.id)}>查看「{topic.name}」相关论文</button>)}
      </section>}
      <div className="paper-list">
        {(showingRelated ? related : papers).map((paper) => {
          const key = paperKey(paper);
          const isOpen = expanded === key;
          const pending = explaining === key;
          const failure = explanationError?.key === key ? explanationError.message : "";
          const ai = cache.explanations[key] ?? (pending ? preview : undefined);
          const bookmarked = saved.includes(paper.id);
          return <article key={key} className={isOpen ? "paper-entry open" : "paper-entry"}>
            <button className="paper-title" data-tour="paper-results" aria-expanded={isOpen} onClick={() => togglePaper(paper)}>
              <h2 lang="en">{paper.title}</h2><ChevronDown size={17} />
              {ai?.title && <strong>{ai.title}</strong>}
              {ai?.takeaway && <span>{ai.takeaway}</span>}
            </button>
            {isOpen && <div className="paper-detail">
              <p className="paper-authors">{paper.authors}</p>
              {(ai?.problem || ai?.method || ai?.contribution) && <dl>
                {ai.problem && <><dt>研究问题</dt><dd>{ai.problem}</dd></>}
                {ai.method && <><dt>方法</dt><dd>{ai.method}</dd></>}
                {ai.contribution && <><dt>贡献</dt><dd>{ai.contribution}</dd></>}
              </dl>}
              {pending ? <div className="paper-row paper-explain" role="status">
                <LoaderCircle size={15} className="animate-spin" /><span>解读中…</span>
              </div> : !ai && <div className="paper-row paper-explain">
                <button type="button" className="button-secondary" disabled={!!explaining || !paper.summary || !service}
                  title={failure ? "改用非流式解读，仍只发送标题和摘要" : undefined} onClick={() => void explain(paper)}>
                  <Sparkles size={15} />{failure ? "重新解读" : "AI 解读"}
                </button>
                {failure ? <span role="alert">{failure}</span>
                  : <span>{service ? `仅发送标题和摘要给 ${service}` : "请先在设置中配置智能服务"}</span>}
              </div>}
              <p lang="en">{paper.summary}</p>
            </div>}
            <footer className="paper-row">
              {!showingRelated && !isRead(paper) && <i aria-label="未读" />}
              <time dateTime={paper.updated}>{localDateKey(new Date(paper.updated))}</time>
              <span>{paper.category}</span>
              {paper.version > 1 && <span className="paper-version">修订 v{paper.version}</span>}
              <button onClick={() => open(paper)}><ExternalLink size={15} />原文</button>
              <button onClick={() => open(paper, true)}><FileText size={15} />PDF</button>
              <button onClick={() => void save(paper)} disabled={!!saving || bookmarked} aria-label={bookmarked ? "已收藏" : `收藏 ${paper.title}`}>
                {bookmarked ? <Check size={15} /> : <BookmarkPlus size={15} />}{bookmarked ? "已收藏" : "收藏"}
              </button>
            </footer>
          </article>;
        })}
      </div>
    </>}
  </div>;
}
