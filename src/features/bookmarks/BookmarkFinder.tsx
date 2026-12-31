import { useMemo, useRef, useState } from "react";
import { Bookmark as Mark, Sparkles, X } from "lucide-react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getAiServiceConfig, type AiSettings } from "../../shared/aiService";
import type { Bookmark } from "./types";
import { bookmarkHostname } from "./url";
import { LocalBookmarkIcon } from "./BookmarkIcon";
import "./finder.css";

const synonyms = [
  ["配色", "色板", "颜色", "color", "palette", "colour", "couleur"],
  ["论文", "文献", "paper", "arxiv", "scholar"],
  ["服务器", "云主机", "vps", "cloud", "hosting"],
  ["无人机", "drone", "uav"], ["图片", "图像", "image", "photo"],
  ["翻译", "translate", "translation"], ["大模型", "ai", "llm"],
  ["仿真", "simulator", "simulation"], ["免费", "free"],
];

// Strip conversational phrases before segmentation so adjacent words don't form accidental matches.
const filler = /能不能|能否|你能|我想|有没有|想要|帮忙找|麻烦|请问|帮我|帮忙|找一下|找个|找找|找到|查找|搜索|之前|以前|上次|可以|用来|一下|记得|收藏过|收藏|保存过|相关|有关|关于|那个|一个|书签|网站|网址|链接|我的|的|[吗么呢]$/g;
const compoundTerms = synonyms.flat().filter((word) => /^[\p{Script=Han}]{3,}$/u.test(word));
const stopWords = new Set(["the", "for", "can", "you", "find", "my", "me", "bookmark", "bookmarks", "about", "please"]);

function terms(text: string) {
  const words = new Set<string>();
  let cleaned = text.toLowerCase().replace(filler, " ");
  for (const word of compoundTerms) {
    if (!cleaned.includes(word)) continue;
    words.add(word);
    cleaned = cleaned.split(word).join(" ");
  }
  const specific = cleaned.replace(/工具|平台|软件|服务/g, " ");
  const query = words.size || /[a-z0-9]{2}|[\p{Script=Han}]{2}/u.test(specific) ? specific : cleaned;
  const tokens = query.match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? [];
  for (const token of tokens) {
    if (token.length < 2 || stopWords.has(token)) continue;
    words.add(token);
    if (!/^[a-z0-9]/.test(token)) {
      for (let i = 1; i < token.length; i++) words.add(token.slice(i - 1, i + 1));
    }
  }
  for (const group of synonyms) {
    if (group.some((word) => words.has(word))) {
      group.forEach((word) => words.add(word));
    }
  }
  return [...words].map((word) => {
    const exact = /^[a-z0-9]{2}$/.test(word) ? new RegExp(`\\b${word}\\b`) : null;
    return (field: string) => exact ? exact.test(field) : field.includes(word);
  });
}

const excerpt = (value: string, limit: number) => value.replace(/https?:\/\/\S+/gi, "…").slice(0, limit);

export function shortlist(items: Bookmark[], folders: Map<string, string>, questions: string[], excluded: string[] = []) {
  const queries = questions.map(terms).filter((words) => words.length);
  if (!queries.length) return [];
  const excludedSet = excluded.length > 0 ? new Set(excluded) : null;
  const matched: Array<{ item: Bookmark; score: number; folder: string; domain: string }> = [];
  for (const item of items) {
    if (excludedSet?.has(item.id)) continue;
    let domain: string;
    try { domain = bookmarkHostname(item.url); } catch { continue; }
    const folder = (item.folderId && folders.get(item.folderId)) || item.folderName || "";
    const primary = [item.title, domain, ...item.tags].join(" ").toLowerCase();
    const secondary = [folder, item.description].join(" ").toLowerCase();
    let score = 0;
    let allMatched = true;
    for (const words of queries) {
      let relevance = 0;
      for (const match of words) {
        if (match(primary)) relevance += 3;
        else if (match(secondary)) relevance += 1;
      }
      if (!relevance) {
        allMatched = false;
        break;
      }
      score += relevance;
    }
    if (allMatched) matched.push({ item, score, folder, domain });
  }
  return matched.sort((a, b) => b.score - a.score).slice(0, 12).map(({ item, score, folder, domain }) => ({
    id: item.id, score, data: {
      title: excerpt(item.title, 100), domain: domain.slice(0, 150), folder: excerpt(folder, 70),
      description: excerpt(item.description, 160), tags: item.tags.slice(0, 5).map((tag) => excerpt(tag, 24)),
    },
  }));
}

interface Hit { index: number; reason: string }

export function BookmarkFinder({ items, folders, onOpen, initial }: {
  items: Bookmark[]; folders: Map<string, string>; onOpen: (item: Bookmark) => void; initial: string;
}) {
  const [text, setText] = useState(initial);
  const [questions, setQuestions] = useState<string[]>([]);
  const [rows, setRows] = useState<ReturnType<typeof shortlist>>([]);
  const [service, setService] = useState<AiSettings>();
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [excluded, setExcluded] = useState<string[]>([]);
  // Keep just the last successful answer per action, only while this finder is mounted.
  const lastRank = useRef<{ key: string; hits: Hit[] } | null>(null);
  const lastKeywords = useRef<{ key: string; words: string[] } | null>(null);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const excludedSet = useMemo(() => new Set(excluded), [excluded]);
  const candidates = useMemo(
    () => rows.filter((r) => byId.has(r.id) && !excludedSet.has(r.id)),
    [byId, excludedSet, rows],
  );
  const results = hits.length ? hits.flatMap(({ index, reason }) => rows[index] ? [{ ...rows[index], reason }] : [])
    : candidates.map((row) => ({ ...row, reason: "" }));

  async function refine() {
    if (busy) return;
    setNote("");
    setBusy(true);
    let pending = true;
    try {
      const config = service ?? await getAiServiceConfig();
      if (!config.configured) {
        setNote("请先在设置中启用智能服务");
        return;
      }
      const args = { questions, serviceName: config.displayName, endpoint: config.baseUrl };
      const key = JSON.stringify([config.profileId, config.provider, config.model, args, candidates]);
      const rank = lastRank.current?.key === key ? lastRank.current.hits : undefined;
      const words = lastKeywords.current?.key === key ? lastKeywords.current.words : undefined;
      if (!service && !rank && !words) {
        setService(config);
        return;
      }
      setService(undefined);
      if (!rows.length) {
        const keywords = words ?? await invoke<string[]>("bookmark_keywords", args);
        if (keywords.length) lastKeywords.current = { key, words: keywords };
        const options = shortlist(items, folders, [keywords.join(" ")], excluded);
        setRows(options);
        if (!options.length) setNote("换了关键词也没找到，再补充一点线索吧");
        return;
      }
      setRows(candidates);
      if (rank) {
        setHits(rank);
        return;
      }
      const updates = new Channel<Hit>((hit) => { if (pending) setHits([hit]); });
      const matches = await invoke<Hit[]>("seek_bookmarks", {
        ...args, candidates: candidates.map((r) => r.data), updates,
      });
      setHits(matches);
      if (matches.length) lastRank.current = { key, hits: matches };
      else setNote("AI 没有找到更合适的结果，已保留本地候选");
    } catch (err) {
      setHits([]);
      setService(undefined);
      setNote(typeof err === "string" ? err : "智能服务暂不可用，已保留本地候选");
    } finally {
      pending = false;
      setBusy(false);
    }
  }

  function reset() {
    setText(""); setQuestions([]); setRows([]); setExcluded([]); setHits([]); setService(undefined); setNote("");
  }

  return <section className="bookmark-finder" aria-label="智能寻签">
    {questions.length > 0 && <div className="finder-line"><span>{questions.join(" · ")}</span>
      <button disabled={busy} onClick={reset}>重新开始</button></div>}
    <form className="finder-line" onSubmit={(event) => {
      event.preventDefault();
      if (!text.trim() || busy) return;
      const next = [...questions, text.trim()].slice(-4);
      const options = shortlist(items, folders, next, excluded);
      setRows(options); setQuestions(next); setText(""); setService(undefined); setHits([]);
      setNote(options.length ? "" : "没找到匹配的书签，试试用途、领域或网站名");
    }}>
      <input aria-label="描述书签用途" maxLength={300} disabled={busy || !!service} value={text}
        onChange={(e) => setText(e.target.value)} placeholder={questions.length ? "补充一点线索…" : "比如，之前收藏的那个能从图片里提取配色的网站"} />
      <button className="button-primary" disabled={busy || !!service || !text.trim()}>{questions.length ? "继续找" : "找书签"}</button>
    </form>
    {!!questions.length && !rows.length && <div className="finder-line">
      <span>{service ? `仅向 ${service.displayName} 发送上方问题` : "试试同义词和英文名"}</span>
      {service && <button disabled={busy} onClick={() => setService(undefined)}>取消</button>}
      <button className="button-secondary" disabled={busy} onClick={refine}>
        <Sparkles size={15} />{busy ? "处理中…" : service ? "确认发送" : "AI 换词查找"}
      </button>
    </div>}
    {!!candidates.length && <div className="finder-line">
      <strong>{service ? `本地候选 · ${candidates.length} 条，确认后将问题和候选资料发给 ${service.displayName}` : hits.length ? "AI 精选" : `本地候选 · ${candidates.length}`}</strong>
      {service && <button disabled={busy} onClick={() => setService(undefined)}>取消</button>}
      {hits.length ? <button disabled={busy} onClick={() => setHits([])}>{busy ? "精选中…" : "全部候选"}</button> :
        <button className="button-secondary" disabled={busy} onClick={refine}><Sparkles size={15} />{busy ? "处理中…" : service ? "确认发送" : "AI 精选"}</button>}
    </div>}
    {note && <div role="status">{note}</div>}
    <div className="finder-results">
      {results.map(({ id, data, reason }) => {
        const item = byId.get(id);
        if (!item) return null;
        return <div key={id} className="finder-line">
          <button onClick={() => onOpen(item)} className="finder-open">
            <LocalBookmarkIcon url={service ? undefined : item.url} src={service ? null : item.faviconUrl} fallback={<Mark size={18} />} />
            <span><strong>{data.title}</strong> {data.domain} · {data.folder || "未归档"}
              {service && <span>{[data.description, ...data.tags].filter(Boolean).join(" · ")}</span>}
              {reason && <span>{reason}</span>}</span>
          </button>
          {!hits.length && <button disabled={busy} aria-label={`排除 ${data.title}`} title="排除此书签" onClick={() => {
            setExcluded([...excluded, id]);
            if (candidates.length === 1) setService(undefined);
          }}><X size={15} /></button>}
        </div>;
      })}
    </div>
  </section>;
}
