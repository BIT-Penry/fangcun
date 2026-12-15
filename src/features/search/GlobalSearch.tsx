import { shortcut } from "../../shared/shortcut";
import { useEffect, useRef, useState } from "react";
import { Bookmark, Boxes, CornerDownLeft, ExternalLink, MessageSquareText, Search, Settings, Wrench, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { useBookmarksStore } from "../bookmarks/BookmarksContext";
import { usePromptsStore } from "../prompts/PromptsContext";
import { SECTIONS } from "../settings/settingsSections";
import { useSkillsStore } from "../skills/SkillsContext";
import { matchesTool, TOOLS } from "../tools/toolCatalog";

const GROUPS = [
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

function searchDestinations(query: string): Result[] {
  const search = query.toLowerCase();
  return [
    ...TOOLS.filter((tool) => search === "工具箱" || matchesTool(tool, search))
      .map((tool) => ({
        kind: "tools" as const, title: tool.name, image: `/tool-art/${tool.id}.svg`, path: "/tools/" + tool.id,
        description: tool.detail + " · " + ("access" in tool ? tool.access : "仅在本机"),
      })),
    ...SECTIONS.filter(({ label, description, aliases }) =>
      [label, description, aliases, "设置"].some((text) => text.toLowerCase().includes(search)))
      .map(({ id, label, description, icon }) => ({
        kind: "settings" as const, title: label, path: "/settings#" + id, description, icon,
      })),
  ];
}

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { preference } = useBrowserPreference();
  const bookmarksRepository = useBookmarksStore();
  const promptsRepository = usePromptsStore();
  const skillsRepository = useSkillsStore();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [status, setStatus] = useState<"idle" | "searching" | "error">("idle");
  const [active, setActive] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const selected = results[active];

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const timer = window.setTimeout(() => input.current?.focus(), 0);
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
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
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setStatus("idle");
      setFeedback("");
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !trimmed) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const destinations = searchDestinations(trimmed);
      void Promise.all([
        bookmarksRepository.searchBookmarks(trimmed, 5),
        promptsRepository.searchPrompts(trimmed, 5),
        skillsRepository.searchSkills(trimmed, 5),
      ]).then(([bookmarks, prompts, skills]) => {
        if (cancelled) return;
        setResults([
          ...destinations,
          ...bookmarks.map((b) => ({
            kind: "bookmarks" as const, title: b.title, description: b.url, copy: b.url, url: b.url,
            path: "/bookmarks?edit=" + encodeURIComponent(b.id),
          })),
          ...prompts.map((p) => ({
            kind: "prompts" as const, title: p.title || "未命名提示词", description: p.content.replace(/\s+/g, " ").slice(0, 100),
            copy: p.content, path: "/prompts?open=" + encodeURIComponent(p.id),
          })),
          ...skills.map((s) => ({
            kind: "skills" as const, title: s.name, description: s.description || s.content.replace(/\s+/g, " ").slice(0, 100),
            copy: s.content, path: "/skills/" + encodeURIComponent(s.id),
          })),
        ]);
        setStatus("idle");
      }).catch(() => {
        if (cancelled) return;
        setResults(destinations);
        setStatus("error");
      });
    }, 160);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [attempt, bookmarksRepository, open, promptsRepository, query, skillsRepository]);

  if (!open) return null;
  const go = (path: string) => { navigate(path); onClose(); };

  return (
    <div className="dialog-backdrop search-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="global-search-title" className="global-search"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !selected) return;
          const field = input.current;
          const inSearch = event.target === field;
          if (!inSearch && !(event.target as HTMLElement).closest(".search-row")) return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const next = (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            setActive(next);
            setFeedback("");
            field?.focus();
            document.getElementById("search-hit-" + next)?.scrollIntoView?.({ block: "nearest" });
          } else if (inSearch && event.key === "Enter") {
            event.preventDefault();
            go(selected.path);
          } else if (selected.copy !== undefined && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
            if (inSearch && field?.selectionStart !== field?.selectionEnd) return;
            event.preventDefault();
            if (!navigator.clipboard) { setFeedback("无法访问剪贴板"); return; }
            void navigator.clipboard.writeText(selected.copy).then(() => setFeedback("已复制"), () => setFeedback("复制失败，请重试"));
          }
        }}>
        <h2 id="global-search-title" className="sr-only">全局搜索</h2>
        <div className="global-search-input">
          <Search aria-hidden="true" size={19} />
          <input ref={input} type="search" aria-label="搜索方寸" value={query} placeholder="搜索书签、提示词、技能、工具和设置"
            aria-controls="search-hits" aria-activedescendant={selected ? "search-hit-" + active : undefined}
            onChange={(event) => {
              const value = event.target.value;
              setQuery(value);
              setResults([]);
              setActive(0);
              setFeedback("");
              setStatus(value.trim() ? "searching" : "idle");
            }} />
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭搜索" title="关闭搜索 (Esc)"><X aria-hidden="true" size={17} /></button>
        </div>
        <div className="global-search-results" id="search-hits" hidden={!query.trim()}>
          {status === "searching" && <p role="status" className="compact-empty">正在搜索…</p>}
          {status === "error" && <p role="alert" className="compact-empty search-error">本机资料搜索失败，请稍后重试 <button type="button" onClick={() => {
            setStatus("searching");
            setAttempt((current) => current + 1);
            input.current?.focus();
          }}>重试</button></p>}
          {status === "idle" && query.trim() && !results.length && <p className="compact-empty">没有找到相关内容</p>}
          {GROUPS.map(({ key, label, icon, action }) => results.some((r) => r.kind === key) && (
            <section key={key} className="search-group">
              <header><span>{label}</span>{key !== "tools" && key !== "settings" && <button type="button" aria-label={"查看全部" + label}
                onClick={() => go("/" + key + "?q=" + encodeURIComponent(query.trim()))}>查看全部</button>}</header>
              {results.map((result, i) => {
                if (result.kind !== key) return null;
                const Icon = result.icon ?? icon;
                const url = result.url;
                return (
                  <div key={result.path} className={"search-row" + (i === active ? " active" : "")} onFocus={() => setActive(i)}>
                    <button type="button" id={"search-hit-" + i} className="search-result" aria-label={action + " " + result.title}
                      aria-describedby={"search-info-" + i} onClick={() => go(result.path)}>
                      {result.image ? <img src={result.image} width={38} height={38} alt="" /> : <Icon size={18} aria-hidden="true" />}
                      <span className="search-hit-copy"><strong>{result.title}</strong><small id={"search-info-" + i}>{result.description}</small></span>
                      {(i === active || key === "bookmarks") && <span className="search-hit-action">{action}{i === active && <CornerDownLeft size={14} aria-hidden="true" />}</span>}
                    </button>
                    {url && <button type="button" className="search-open-url" aria-label={"打开网页 " + result.title}
                      onClick={() => void openExternalUrl(url, preference).then(onClose, () => setFeedback("无法打开网页，请复制链接重试"))}>
                      打开网页<ExternalLink size={13} aria-hidden="true" />
                    </button>}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
        {query.trim() && <footer className="search-hints"><span role="status">{feedback || (results.length ? results.length + " 条结果" : "")}</span>
          {selected && <><kbd>↑ ↓</kbd>选择 <kbd>↵</kbd>{selected.kind === "bookmarks" ? "编辑书签" : "打开"}
            {selected.copy !== undefined && <><kbd>{shortcut("C")}</kbd>{selected.kind === "bookmarks" ? "复制链接" : "复制正文"}</>}</>}
          <kbd>Esc</kbd>关闭
        </footer>}
      </section>
    </div>
  );
}
