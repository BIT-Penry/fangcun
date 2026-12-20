import { shortcut } from "../../shared/shortcut";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, Bookmark, Boxes, CornerDownLeft, ExternalLink, MessageSquareText, Search, Settings, Wrench } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { useBookmarksStore } from "../bookmarks/BookmarksContext";
import { usePromptsStore } from "../prompts/PromptsContext";
import { SECTIONS } from "../settings/settingsSections";
import { useSkillsStore } from "../skills/SkillsContext";
import { readPins } from "../tools/pins";
import { matchesTool, TOOLS } from "../tools/toolCatalog";
import "./search.css";

const GROUPS = [
  { key: "home", label: "首页", icon: BookOpen, action: "打开追踪" },
  { key: "tools", label: "工具箱", icon: Wrench, action: "打开工具" },
  { key: "settings", label: "设置", icon: Settings, action: "打开设置" },
  { key: "bookmarks", label: "书签", icon: Bookmark, action: "编辑书签" },
  { key: "prompts", label: "提示词", icon: MessageSquareText, action: "打开提示词" },
  { key: "skills", label: "技能库", icon: Boxes, action: "打开技能" },
] as const;

interface Result {
  kind: typeof GROUPS[number]["key"];
  path: string;
  title: string;
  description: string;
  copy?: string;
  url?: string;
  image?: string;
  icon?: typeof Settings;
}

function toolResult(tool: typeof TOOLS[number]): Result {
  return {
    kind: "tools", title: tool.name, image: `/tool-art/${tool.id}.svg`, path: "/tools/" + tool.id,
    description: tool.detail + " · " + ("access" in tool ? tool.access : "仅在本机"),
  };
}

function searchDestinations(query: string): Result[] {
  const search = query.toLowerCase();
  return [
    ...(["论文", "论文追踪", "追踪", "文献", "arxiv", "paper", "papers"].includes(search) ? [{
      kind: "home" as const, title: "论文追踪", path: "/#papers", description: "搜索论文、管理追踪主题与查看未读文献",
    }] : []),
    ...TOOLS.filter((tool) => search === "工具箱" || matchesTool(tool, search))
      .map(toolResult),
    ...SECTIONS.filter(({ label, description, aliases }) =>
      [label, description, aliases, "设置"].some((text) => text.toLowerCase().includes(search)))
      .map(({ id, label, description, icon }) => ({
        kind: "settings" as const, title: label, path: "/settings#" + id, description, icon,
      })),
  ];
}

const SOURCES = ["bookmarks", "prompts", "skills"] as const;
type Source = typeof SOURCES[number];
// Each source can be pending (absent), unavailable (null), or ready (including no matches).
type Matches = Partial<Record<Source, Result[] | null>>;

function useLibrarySearch() {
  const bookmarks = useBookmarksStore();
  const prompts = usePromptsStore();
  const skills = useSkillsStore();
  const [query, setQuery] = useState("");
  const term = query.trim();
  const [matches, setMatches] = useState<Matches>({});
  const retry = useRef<(source: Source) => void>(() => {});

  useEffect(() => {
    if (!term) return;
    let cancelled = false;
    const loaders: Record<Source, () => Promise<Result[]>> = {
      bookmarks: async () => (await bookmarks.searchBookmarks(term, 5)).map((b) => ({
        kind: "bookmarks", title: b.title, description: b.url, copy: b.url, url: b.url,
        path: "/bookmarks?edit=" + encodeURIComponent(b.id),
      })),
      prompts: async () => (await prompts.searchPrompts(term, 5)).map((p) => ({
        kind: "prompts", title: p.title || "未命名提示词", description: p.content.replace(/\s+/g, " ").slice(0, 100),
        copy: p.content, path: "/prompts?open=" + encodeURIComponent(p.id),
      })),
      skills: async () => (await skills.searchSkills(term, 5)).map((s) => ({
        kind: "skills", title: s.name, description: s.description || s.content.replace(/\s+/g, " ").slice(0, 100),
        copy: s.content, path: "/skills/" + encodeURIComponent(s.id),
      })),
    };
    const load = async (source: Source) => {
      const rows = await loaders[source]().catch(() => null);
      if (!cancelled) setMatches((prev) => ({ ...prev, [source]: rows }));
    };
    retry.current = (source) => {
      setMatches((prev) => ({ ...prev, [source]: undefined }));
      void load(source);
    };
    const timer = window.setTimeout(() => SOURCES.forEach(load), 120);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [bookmarks, prompts, skills, term]);

  const failed = SOURCES.filter((key) => matches[key] === null);
  return {
    query,
    term,
    results: SOURCES.flatMap((key) => matches[key] ?? []),
    pending: !!term && SOURCES.some((key) => matches[key] === undefined),
    errors: GROUPS.filter(({ key }) => failed.some((source) => source === key)).map(({ label }) => label),
    retryFailed: () => failed.forEach((key) => retry.current(key)),
    search: (next: string) => {
      setQuery(next);
      if (next.trim() !== term) setMatches({});
    },
  };
}

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <SearchDialog onClose={onClose} /> : null;
}

function SearchDialog({ onClose }: { onClose: () => void }) {
  const { preference } = useBrowserPreference();
  const navigate = useNavigate();
  const [pins] = useState(() => readPins().map((id) => toolResult(TOOLS.find((tool) => tool.id === id)!)));
  const [activePath, setActivePath] = useState("");
  const [feedback, setFeedback] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const actionId = useRef(0);
  const library = useLibrarySearch();
  const { term, pending, errors } = library;
  const results = term ? [...searchDestinations(term), ...library.results] : pins;
  const active = Math.max(0, results.findIndex((result) => result.path === activePath));
  const selected = results[active];

  // A late group may insert rows above the user's current selection.
  useLayoutEffect(() => {
    if (!selected) return;
    setActivePath(selected.path);
    document.getElementById("search-hit-" + active)?.scrollIntoView?.({ block: "nearest" });
  }, [active, selected?.path]);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    // Suspend the blank quick-add editor without unmounting it or losing the caret.
    const underlying = document.querySelector<HTMLElement>(".prompt-editor-dialog")?.closest<HTMLElement>(".dialog-backdrop");
    if (underlying) underlying.hidden = true;
    const timer = window.setTimeout(() => input.current?.focus(), 0);
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
      if (event.key !== "Tab") return;
      const nodes = dialog.current?.querySelectorAll<HTMLElement>("input, button");
      if (!nodes?.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", handleKey, true);
      if (underlying) underlying.hidden = false;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [onClose]);

  const go = (path: string) => { navigate(path); onClose(); };
  const selectPath = (path: string) => {
    actionId.current++;
    setActivePath(path);
    setFeedback("");
  };
  const runAction = (action: Promise<void>, success: () => void, error: string) => {
    const id = ++actionId.current;
    const current = () => dialog.current && id === actionId.current;
    void action.then(() => { if (current()) success(); }, () => { if (current()) setFeedback(error); });
  };
  const openPage = (url: string) => {
    runAction(openExternalUrl(url, preference), onClose, "无法打开网页，请复制链接重试");
  };

  return (
    <div className="dialog-backdrop search-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="global-search-title" className="global-search"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !selected) return;
          const field = input.current;
          const inSearch = event.target === field;
          if (!inSearch && !(event.target as HTMLElement).closest(".search-row")) return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const next = (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            selectPath(results[next].path);
            field?.focus();
          } else if (event.key === "Enter" && selected.url && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            openPage(selected.url);
          } else if (inSearch && event.key === "Enter") {
            event.preventDefault();
            go(selected.path);
          } else if (selected.copy !== undefined && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
            if (inSearch && field?.selectionStart !== field?.selectionEnd) return;
            event.preventDefault();
            if (!navigator.clipboard) { setFeedback("无法访问剪贴板"); return; }
            runAction(navigator.clipboard.writeText(selected.copy), () => setFeedback("已复制"), "复制失败，请重试");
          }
        }}>
        <h2 id="global-search-title" className="sr-only">全局搜索</h2>
        <div className="global-search-input">
          <Search aria-hidden="true" size={19} />
          <input ref={input} type="search" aria-label="搜索方寸" value={library.query} placeholder="搜索书签、提示词、技能、工具和设置"
            aria-controls="search-hits" aria-activedescendant={selected ? "search-hit-" + active : undefined}
            onChange={(event) => {
              const value = event.target.value;
              library.search(value);
              if (value.trim() !== term) selectPath("");
            }} />
          <button type="button" className="search-close" onClick={onClose} aria-label="关闭搜索" title="关闭搜索 (Esc)"><kbd>Esc</kbd></button>
        </div>
        <div className="global-search-results" id="search-hits" hidden={!term && !pins.length}>
          {pending && !results.length && !errors.length && <p role="status" className="compact-empty">正在搜索…</p>}
          {!!errors.length && <p role="alert" className="search-error">{errors.join("、")}搜索失败 <button type="button" onClick={() => {
            library.retryFailed();
            input.current?.focus();
          }}>重试</button></p>}
          {!pending && !errors.length && term && !results.length && <p role="status" className="compact-empty">没有找到相关内容</p>}
          {GROUPS.map(({ key, label, icon, action }) => results.some((r) => r.kind === key) && (
            <section key={key} className="search-group">
              <header><span>{term ? label : "已置顶工具"}</span>{key !== "home" && key !== "tools" && key !== "settings" && <button type="button" aria-label={"查看全部" + label}
                onClick={() => go("/" + key + "?q=" + encodeURIComponent(term))}>查看全部</button>}</header>
              {results.map((result, i) => {
                if (result.kind !== key) return null;
                const Icon = result.icon ?? icon;
                const url = result.url;
                return (
                  <div key={result.path} className={"search-row" + (i === active ? " active" : "")} onFocus={() => selectPath(result.path)}>
                    <button type="button" id={"search-hit-" + i} className="search-result" aria-label={action + " " + result.title}
                      aria-describedby={"search-info-" + i} onClick={() => go(result.path)}>
                      {result.image ? <img src={result.image} width={38} height={38} alt="" /> : <Icon size={18} aria-hidden="true" />}
                      <span className="search-hit-copy"><strong>{result.title}</strong><small id={"search-info-" + i}>{result.description}</small></span>
                      {(i === active || key === "bookmarks") && <span className="search-hit-action">{action}{i === active && <CornerDownLeft size={14} aria-hidden="true" />}</span>}
                    </button>
                    {url && <button type="button" className="search-open-url" aria-label={"打开网页 " + result.title}
                      onClick={() => openPage(url)}>
                      打开网页<ExternalLink size={13} aria-hidden="true" />
                    </button>}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
        {(term || pins.length > 0) && <footer className="search-hints">
          <span role="status">{feedback || (pending && results.length ? "正在搜索资料…" : results.length ? results.length + " 条结果" : "")}</span>
          {selected && <>
            <span><kbd>↑ ↓</kbd>选择</span>
            <span><kbd>↵</kbd>{selected.kind === "bookmarks" ? "编辑书签" : "打开"}</span>
            {selected.url && <span><kbd>{shortcut("Enter")}</kbd>打开网页</span>}
            {selected.copy !== undefined && <span><kbd>{shortcut("C")}</kbd>{selected.kind === "bookmarks" ? "复制链接" : "复制正文"}</span>}
          </>}
        </footer>}
      </section>
    </div>
  );
}
