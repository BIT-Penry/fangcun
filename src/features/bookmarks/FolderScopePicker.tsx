import { Check, ChevronDown, ChevronRight, Folder, FolderOpen, Inbox, Layers3, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { computeFolderBookmarkCounts, groupBookmarksByFolder, UNFILED_SCOPE } from "./folders";
import type { Bookmark, BookmarkFolder } from "./types";
import "./folderScope.css";

interface ScopeProps {
  value: string;
  onChange: (id: string) => void;
  folders: BookmarkFolder[];
  paths: ReadonlyMap<string, string>;
  childrenByParent: ReadonlyMap<string | null, BookmarkFolder[]>;
  trail: BookmarkFolder[];
  items: Bookmark[];
  filtered: boolean;
}

export function FolderScopePicker(props: ScopeProps) {
  const { value, paths, trail } = props;
  const label = value === UNFILED_SCOPE ? "未归档" : trail[trail.length - 1]?.name ?? "全部书签";
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    const dismiss = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("blur", dismiss);
    };
  }, [open]);

  return <div className="bookmark-scope" ref={container}>
    <button type="button" ref={trigger} className="scope-trigger" data-filtered={!!value}
      aria-label="按文件夹筛选" aria-description={paths.get(value) ?? label} title={paths.get(value) ?? label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onKeyDown={event => {
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
        if (event.key === "Escape") setOpen(false);
      }} onClick={() => setOpen(!open)}>
      {value === UNFILED_SCOPE ? <Inbox size={16} /> : <Folder size={16} />}
      <span>{label}</span><ChevronDown size={14} />
    </button>
    {open && <ScopePanel {...props} id={id} close={() => {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }} />}
  </div>;
}

interface Row {
  id: string;
  name: string;
  count: number;
  depth: number;
  expanded?: boolean;
  parent?: string | null;
}

function ScopePanel({ id, close, value, onChange, folders, paths, childrenByParent, trail, items, filtered }:
  ScopeProps & { id: string; close: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState(value);
  const needle = search.trim().toLocaleLowerCase();

  // Count the entire search result before narrowing it to a folder, including siblings.
  const { counts, unfiled } = useMemo(() => {
    const grouped = groupBookmarksByFolder(items);
    return {
      counts: computeFolderBookmarkCounts(folders, childrenByParent, grouped),
      unfiled: grouped.get(null)?.length ?? 0,
    };
  }, [childrenByParent, folders, items]);
  const [expanded, setExpanded] = useState(() => {
    const ids = new Set(trail.slice(0, -1).map(folder => folder.id));
    // Reveal small result sets directly, but keep large libraries compact.
    if (filtered && items.length <= 12) {
      for (const [id, count] of counts) if (count) ids.add(id);
    }
    return ids;
  });

  const rows = useMemo(() => {
    const result: Row[] = [];
    if (!needle) result.push({ id: "", name: "全部书签", count: items.length, depth: 0 });
    if ("未归档".includes(needle) && (!filtered || unfiled || value === UNFILED_SCOPE)) {
      result.push({ id: UNFILED_SCOPE, name: "未归档", count: unfiled, depth: 0 });
    }
    const visible = (folder: BookmarkFolder) => !filtered || counts.get(folder.id) || trail.includes(folder);
    const stack = (childrenByParent.get(null) ?? []).map(folder => ({ folder, depth: 0 })).reverse();
    while (stack.length) {
      const { folder, depth } = stack.pop()!;
      if (!visible(folder)) continue;
      const { id, name, parentId } = folder;
      const children = childrenByParent.get(id) ?? [];
      const isOpen = expanded.has(id);
      if (!needle || (paths.get(id) ?? name).toLocaleLowerCase().includes(needle)) {
        result.push({ id, name, count: counts.get(id) ?? 0, depth: needle ? 0 : depth,
          parent: parentId, expanded: !needle && children.some(visible) ? isOpen : undefined });
      }
      if (needle || isOpen) {
        for (let i = children.length - 1; i >= 0; i--) stack.push({ folder: children[i], depth: depth + 1 });
      }
    }
    return result;
  }, [childrenByParent, counts, expanded, filtered, items, needle, paths, trail, unfiled, value]);
  const index = Math.max(0, rows.findIndex(row => row.id === cursor));
  const current = rows[index];

  useLayoutEffect(() => {
    const menu = panel.current!;
    const anchor = menu.parentElement!;
    function position() {
      const rect = anchor.getBoundingClientRect();
      const above = rect.top - 18;
      const below = window.innerHeight - rect.bottom - 18;
      const flip = below < 220 && above > below;
      const right = Math.min(window.innerWidth - 14, anchor.parentElement!.getBoundingClientRect().right);
      menu.style.left = Math.min(0, right - rect.left - menu.offsetWidth) + "px";
      menu.style.maxHeight = Math.min(380, flip ? above : below) + "px";
      menu.dataset.above = String(flip);
    }
    position();
    input.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(anchor.parentElement!);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
    };
  }, []);

  useLayoutEffect(() => {
    const list = tree.current;
    const row = list?.children[index] as HTMLElement | undefined;
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
  }, [index, rows]);

  function toggle(id: string) {
    setCursor(id);
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function choose(id: string) {
    onChange(id);
    close();
  }
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!current) return;
    switch (event.key) {
      case "Enter": choose(current.id); break;
      case "ArrowDown": setCursor(rows[Math.min(rows.length - 1, index + 1)].id); break;
      case "ArrowUp": setCursor(rows[Math.max(0, index - 1)].id); break;
      case "Home": if (search) return; setCursor(rows[0].id); break;
      case "End": if (search) return; setCursor(rows[rows.length - 1].id); break;
      case "ArrowRight":
        if (search || current.expanded === undefined) return;
        if (current.expanded) setCursor(rows[index + 1].id);
        else toggle(current.id);
        break;
      case "ArrowLeft":
        if (search) return;
        if (current.expanded) toggle(current.id);
        else if (current.parent) setCursor(current.parent);
        break;
      default: return;
    }
    event.preventDefault();
  }

  return <div id={id} ref={panel} className="scope-panel" role="dialog" aria-label="书签范围">
    <label className="scope-search">
      <Search size={15} aria-hidden="true" />
      <input ref={input} role="combobox" placeholder="搜索文件夹" aria-label="搜索文件夹" autoComplete="off"
        aria-haspopup="tree" aria-expanded="true" aria-controls={id + "-tree"} aria-autocomplete="list"
        aria-activedescendant={current ? id + "-" + index : undefined} value={search}
        onChange={event => { setSearch(event.target.value); setCursor(event.target.value.trim() ? "" : value); }}
        onKeyDown={keyDown} />
    </label>
    <div id={id + "-tree"} ref={tree} className="scope-tree" role="tree" aria-label="文件夹范围">
      {rows.map((row, i) => {
        const special = !row.id || row.id === UNFILED_SCOPE;
        const Icon = !row.id ? Layers3 : special ? Inbox : row.expanded ? FolderOpen : Folder;
        return <div key={row.id} role="treeitem" id={id + "-" + i} aria-label={row.name}
          aria-level={row.depth + 1} aria-selected={value === row.id} aria-expanded={row.expanded}
          aria-description={(row.parent ? paths.get(row.parent) + "，" : "") + row.count + " 条书签"}
          title={paths.get(row.id) ?? row.name}
          className={special ? "scope-row scope-summary" : "scope-row"} data-current={index === i}
          style={{ paddingLeft: special || needle ? 10 : 2 + Math.min(row.depth, 7) * 16 }}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(row.id)}>
          {!special && !needle && (row.expanded === undefined ? <span className="scope-indent" /> :
            <button type="button" tabIndex={-1} aria-label={(row.expanded ? "收起" : "展开") + "文件夹 " + row.name}
              aria-expanded={row.expanded} onClick={event => { event.stopPropagation(); toggle(row.id); }}>
              {row.expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>)}
          <Icon size={15} aria-hidden="true" />
          <span className="scope-name"><span>{row.name}</span>
            {needle && row.parent && <small>{paths.get(row.parent)}</small>}
          </span>
          {value === row.id && <Check className="scope-check" size={14} aria-hidden="true" />}
          <small>{row.count}</small>
        </div>;
      })}
    </div>
    {!rows.length && <p role="status">没有匹配的文件夹</p>}
  </div>;
}
