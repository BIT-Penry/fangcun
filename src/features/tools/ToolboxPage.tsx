import { isWindows } from "../../shared/platform";
import { useEffect, useRef, useState } from "react";
import { Globe2, Pin, Search, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { FeatureGuide } from "../guide/Guide";
import { useSessionState } from "../../shared/useSessionState";
import { CATEGORIES, matchesTool, TOOLS, type ToolId } from "./toolCatalog";
import "./tools.css";

const PIN_KEY = "fangcun:tools:pinned";
const filters = ["全部工具", ...CATEGORIES];

function readPins(): ToolId[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
    if (Array.isArray(stored)) {
      return [...new Set(stored.filter((id): id is ToolId => TOOLS.some((tool) => tool.id === id)))];
    }
  } catch { /* Pins are optional when storage is unavailable. */ }
  return [];
}

export function ToolboxPage() {
  const navigate = useNavigate();
  const [category, setCategory] = useSessionState("fangcun:tools:category", filters[0]);
  const [query, setQuery] = useSessionState("fangcun:tools:search", "");
  const [pins, setPins] = useState(readPins);
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const filter = filters.includes(category) ? category : filters[0];
  const search = typeof query === "string" ? query.trim().toLowerCase() : "";
  const matches = TOOLS.filter((tool) => (filter === filters[0] || tool.group === filter)
    && matchesTool(tool, search));
  const pinned = matches.filter((tool) => pins.includes(tool.id))
    .sort((a, b) => pins.indexOf(a.id) - pins.indexOf(b.id));
  const others = matches.filter((tool) => !pins.includes(tool.id));
  const featuredCount = !search && filter === filters[0] && !pinned.length ? 3 : 0;

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement)?.closest?.("input, textarea, [contenteditable], [role=dialog]")) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const togglePin = (id: ToolId) => {
    const next = pins.includes(id) ? pins.filter((key) => key !== id) : [...pins, id];
    setPins(next);
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next));
      setNotice("");
    } catch {
      setNotice("无法写入本机偏好，本次置顶仅在当前页面生效。");
    }
  };

  const card = (tool: typeof TOOLS[number], large = false) => {
    const isPinned = pins.includes(tool.id);
    const access = "access" in tool ? tool.access : "仅在本机";
    return (
      <article key={tool.id} className={large ? "tool-tile featured" : "tool-tile"} data-tool={tool.id}>
        <Link to={`/tools/${tool.id}`} aria-label={`打开${tool.name}`} aria-describedby={`tool-${tool.id}`}
          data-guide="tool" aria-description={large ? access : `${tool.detail} · ${access}`}>
          <img src={`/tool-art/${tool.id}.svg`} alt="" draggable={false} />
          <div className="tool-copy">
            <h2>{tool.name}{isWindows() && tool.id === "ocr" && <small className="utility-muted">暂不可用</small>}{!large && "access" in tool &&
              <Globe2 className="tool-network" size={14} aria-hidden="true" />}</h2>
            <div id={`tool-${tool.id}`} className={large || search ? undefined : "sr-only"}>
              <p>{tool.detail}</p>
              <span className={large ? "tool-requirement" : "sr-only"}>{large && <Globe2 size={13} aria-hidden="true" />}{access}</span>
            </div>
          </div>
        </Link>
        <button type="button" title={isPinned ? "取消置顶" : "置顶工具"}
          aria-label={`${isPinned ? "取消置顶" : "置顶"}${tool.name}`} aria-pressed={isPinned} onClick={() => togglePin(tool.id)}>
          <Pin size={15} fill={isPinned ? "currentColor" : "none"} aria-hidden="true" />
        </button>
      </article>
    );
  };

  return (
    <section className="toolbox-page">
      <header className="bookmarks-header">
        <h1>工具箱</h1>
        <div className="tool-search" data-tour="tool-search">
          <Search size={16} aria-hidden="true" />
          <input ref={input} type="search" aria-label="搜索工具" placeholder="搜索工具" value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && search && matches.length === 1) {
                event.preventDefault();
                navigate(`/tools/${matches[0].id}`);
              }
              if (event.key === "Escape") { event.preventDefault(); setQuery(""); }
            }} />
          {query ? <button type="button" aria-label="清空搜索" onClick={() => { setQuery(""); input.current?.focus(); }}><X size={15} /></button> : <kbd>/</kbd>}
        </div>
      </header>
      <div className="tool-filters" data-tour="tool-categories" role="group" aria-label="工具分类">
        {filters.map((item) => <button key={item} type="button" aria-pressed={filter === item}
          onClick={() => setCategory(item)}>{item}</button>)}
        <span role="status">{search && matches.length === 1 ? "回车打开" : `${matches.length} 项工具`}</span>
      </div>
      <FeatureGuide name="tools" />
      {notice && <p className="tool-warning" role="alert">{notice}</p>}
      {pinned.length > 0 && <section className="tool-pinned" aria-label="已置顶">
        <h2><Pin size={14} aria-hidden="true" />已置顶</h2>
        <div className="tool-grid">{pinned.map((tool) => card(tool))}</div>
      </section>}
      {featuredCount > 0 && <section className="tool-featured" aria-label="推荐工具">
        {others.slice(0, featuredCount).map((tool) => card(tool, true))}
      </section>}
      {others.length > 0 && <div className="tool-grid">
        {others.slice(featuredCount).map((tool) => card(tool))}
      </div>}
      {!matches.length && <div className="tools-empty">
        <Search size={24} aria-hidden="true" />
        <h2>没有匹配的工具</h2>
        <button type="button" className="button-secondary" onClick={() => {
          setQuery(""); setCategory(filters[0]); input.current?.focus();
        }}>查看全部工具</button>
      </div>}
    </section>
  );
}
