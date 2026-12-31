import { confirmAction } from "../../shared/confirmAction";
import { tip } from "../guide/tips";
import { BookmarkFinder } from "./BookmarkFinder";
import { type FormEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Bookmark as BookmarkIcon, Check, ChevronDown, ChevronRight, Clipboard, Download, ExternalLink, Folder, FolderOpen, FolderPlus, Layers3, LayoutGrid, List, MoreHorizontal, Pencil, Pin, Plus, RefreshCw, Search, Sparkles, Tag, Trash2, Upload, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { BookmarkEditor } from "./BookmarkEditor";
import { FillSiteIcons, SiteIconProgress } from "./FillSiteIcons";
import { LocalBookmarkIcon } from "./BookmarkIcon";
import { buildBookmarkHtml } from "./export";
import { parseBookmarkHtml } from "./import";
import { fetchBookmarkMetadata, fetchImportBookmarkMetadata, type BookmarkRecipient } from "./metadata";
import { getAiServiceConfig } from "../../shared/aiService";
import { useBookmarksStore } from "./BookmarksContext";
import type { Bookmark, BookmarkFolder, BookmarkImportPreview, BookmarkImportStrategy, BookmarkInput } from "./types";
import { bookmarkHostname, normalizeBookmarkUrl } from "./url";
import { openExternalUrl } from "../../shared/openExternal";
import { useSessionState } from "../../shared/useSessionState";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import {
  collectDescendantFolderIds,
  computeFolderBookmarkCounts,
  folderPathById,
  groupBookmarksByFolder,
  groupFoldersByParent,
} from "./folders";
import "./bookmarkImport.css";

const ZH_COLLATOR = new Intl.Collator("zh-CN");
const TITLE_COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const DOMAIN_COLLATOR = new Intl.Collator("en", { sensitivity: "base" });
const EMPTY_BOOKMARKS: Bookmark[] = [];
const EMPTY_FOLDERS: BookmarkFolder[] = [];
const EMPTY_BOOKMARKS_BY_FOLDER: ReadonlyMap<string | null, Bookmark[]> = new Map();
const EMPTY_FOLDER_COUNTS: ReadonlyMap<string, number> = new Map();

function compareIsoTimestamp(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

interface BookmarkCardProps {
  bookmark: Bookmark;
  folderPath: string;
  copied: boolean;
  onOpen: (bookmark: Bookmark) => void;
  onCopy: (bookmark: Bookmark) => void;
  onTogglePin: (bookmark: Bookmark) => void;
  onSelectFolder: (folderId: string) => void;
  onEdit: (bookmark: Bookmark) => void;
  onRefresh: (bookmark: Bookmark) => void;
  onDelete: (bookmark: Bookmark) => void;
}

type DragItem = { kind: "folder" | "bookmark"; id: string };
type BookmarkSort = "updated-desc" | "created-desc" | "created-asc" | "title-asc" | "title-desc" | "domain-asc";
type ImportEnrichment = "local" | "web" | BookmarkRecipient;

type ImportAiServiceState =
  | { status: "idle" | "loading" | "unconfigured" | "invalid" | "error" }
  | { status: "ready"; recipient: BookmarkRecipient; host: string };

function ImportOptions({ value, onChange, count, disabled }: {
  value: ImportEnrichment;
  onChange: (next: ImportEnrichment) => void;
  count: number;
  disabled: boolean;
}) {
  const online = value !== "local";
  const [serviceState, setServiceState] = useState<ImportAiServiceState>({ status: "idle" });
  const recipient = serviceState.status === "ready" ? serviceState.recipient : null;
  useEffect(() => {
    if (!online) {
      setServiceState({ status: "idle" });
      return;
    }
    let active = true;
    setServiceState({ status: "loading" });
    void getAiServiceConfig().then((config) => {
      if (!active) return;
      if (!config.configured) {
        setServiceState({ status: "unconfigured" });
        return;
      }
      let target: URL;
      try {
        target = new URL(config.baseUrl);
      } catch {
        setServiceState({ status: "invalid" });
        return;
      }
      if (!config.displayName?.trim() || !["https:", "http:"].includes(target.protocol) || target.username || target.password) {
        setServiceState({ status: "invalid" });
        return;
      }
      setServiceState({
        status: "ready",
        recipient: { name: config.displayName, endpoint: config.baseUrl },
        host: target.host,
      });
    }).catch(() => {
      if (active) setServiceState({ status: "error" });
    });
    return () => { active = false; };
  }, [online]);

  if (!count) return null;
  const hint = serviceState.status === "ready"
    ? `本次最多 ${count} 条：将网页域名、标题、简介和正文片段发送给 ${serviceState.recipient.name}（${serviceState.host}），可能产生费用。`
    : serviceState.status === "loading"
      ? "正在读取本机服务设置…"
      : serviceState.status === "unconfigured"
        ? "尚无可用的智能服务，可先在「设置」中配置。"
        : serviceState.status === "invalid"
          ? "无法核对接收服务，仍可使用网页原始资料。"
          : serviceState.status === "error"
            ? "未能读取智能服务设置，仍可使用网页原始资料。"
            : "";

  return <fieldset disabled={disabled} className="import-privacy">
    <legend>导入后处理</legend>
    <p className="import-security-note">
      {online
        ? `确认后将最多联网补全本次 ${count} 条书签的缺失资料。含私密链接时，建议仅在本机导入。`
        : `本次 ${count} 条书签仅在本机导入，联网默认关闭。`}
    </p>
    <label className="import-enrichment-option">
      <input type="checkbox" checked={online} onChange={(event) => {
        setServiceState({ status: "idle" });
        onChange(event.target.checked ? "web" : "local");
      }} />
      <span><strong>联网补全网页资料</strong>
        <small>访问书签网站，补全缺失的简介和图标地址，保留原标题。导入后可点「补全图标」下载到本机。</small>
      </span>
    </label>
    {online && <label className="import-enrichment-option">
      <input type="checkbox" checked={typeof value === "object"} disabled={!recipient}
        onChange={(event) => onChange(event.target.checked && recipient ? recipient : "web")} />
      <span><strong>用 AI 生成缺失的简介</strong><small aria-live="polite">{hint}</small></span>
    </label>}
  </fieldset>;
}

type FolderDeleteRequest = {
  id: string;
  path: string;
  parentId: string | null;
  descendantIds: Set<string>;
  childCount: number;
  bookmarkCount: number;
};
type PointerDragSession = {
  item: DragItem;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
};
type FolderContextMenu = {
  folderId: string | null;
  folderName: string;
  x: number;
  y: number;
  mode: "menu" | "create" | "rename";
};
const ROOT_DROP_TARGET = "__root__";
const BOOKMARK_CARD_BATCH_SIZE = 48;

function localDateForFilename(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function FolderPathBadge({ folderPath, onClick }: { folderPath: string; onClick?: () => void }) {
  const parts = folderPath.split(" / ").map((segment) => segment.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const leaf = parts[parts.length - 1];
  const parentText = parts.length === 2 ? parts[0] : parts.length >= 3 ? `${parts[0]} · …` : "";

  return (
    <button
      type="button"
      className="bookmark-folder-pill"
      title={`筛选文件夹：${folderPath}`}
      onClick={onClick}
    >
      <Folder aria-hidden="true" size={12} />
      {parentText && (
        <>
          <span className="folder-parent">{parentText}</span>
          <ChevronRight aria-hidden="true" size={11} className="folder-sep" />
        </>
      )}
      <strong className="folder-leaf">{leaf}</strong>
    </button>
  );
}

function BookmarkRow({
  bookmark, folderPath, copied, onOpen, onCopy, onTogglePin, onSelectFolder, onEdit, onRefresh, onDelete,
}: BookmarkCardProps) {
  const domain = bookmarkHostname(bookmark.url);
  const [menu, setMenu] = useState<"up" | "down" | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (!actions.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      setMenu(null);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  return (
    <article className="bookmark-row">
      <button type="button" className="bookmark-row-main" aria-label={`打开 ${bookmark.title}`}
        title={bookmark.description || bookmark.url} onClick={() => onOpen(bookmark)}>
        <span className="bookmark-monogram">
          {domain.slice(0, 1).toUpperCase()}
          <LocalBookmarkIcon url={bookmark.url} src={bookmark.faviconUrl} />
        </span>
        <span><strong>{bookmark.title}</strong><small>{domain}</small></span>
        {bookmark.pinnedAt && <Pin size={13} aria-label="已置顶" />}
      </button>
      {bookmark.folderId
        ? <button className="bookmark-row-folder" title={folderPath} onClick={() => onSelectFolder(bookmark.folderId!)}>
            <Folder size={15} /><span>{bookmark.folderName || folderPath}</span>
          </button>
        : <span className="bookmark-row-folder"><FolderOpen size={15} />未归档</span>}
      {bookmark.tags.length > 0 && <div className="bookmark-row-tags" title={bookmark.tags.join("、")}>
        <span>{bookmark.tags[0]}</span>
        {bookmark.tags.length > 1 && <small>+{bookmark.tags.length - 1}</small>}
      </div>}
      <div className="bookmark-row-actions">
        <button className="icon-button" title="编辑" aria-label={`编辑 ${bookmark.title}`} onClick={() => onEdit(bookmark)}><Pencil size={15} /></button>
        <button className={copied ? "icon-button copied" : "icon-button"} title={copied ? "已复制" : "复制链接"}
          aria-label={`复制 ${bookmark.title} 的链接`} onClick={() => onCopy(bookmark)}>{copied ? <Check size={15} /> : <Clipboard size={15} />}</button>
        <div ref={actions}>
          <button className="icon-button" title="更多操作" aria-label={`更多操作 ${bookmark.title}`} ref={trigger} aria-expanded={Boolean(menu)}
            onClick={(event) => setMenu(menu ? null : event.currentTarget.getBoundingClientRect().bottom > window.innerHeight - 148 ? "up" : "down")}>
            <MoreHorizontal size={17} />
          </button>
          {menu && <div className={`bookmark-row-menu ${menu}`} onClick={() => setMenu(null)}>
            <button onClick={() => onTogglePin(bookmark)}><Pin size={15} />{bookmark.pinnedAt ? "取消置顶" : "置顶"}</button>
            <button onClick={() => onRefresh(bookmark)}><RefreshCw size={15} />更新网页信息</button>
            <button className="danger" onClick={() => onDelete(bookmark)}><Trash2 size={15} />删除书签</button>
          </div>}
        </div>
      </div>
    </article>
  );
}

function BookmarkCard({
  bookmark, folderPath, copied, onOpen, onCopy, onTogglePin, onSelectFolder, onEdit, onRefresh, onDelete,
}: BookmarkCardProps) {
  const domain = bookmarkHostname(bookmark.url);
  const isPinned = Boolean(bookmark.pinnedAt);
  const visibleTags = bookmark.tags.slice(0, 3);
  const overflowTagCount = bookmark.tags.length - visibleTags.length;

  return (
    <article className={isPinned ? "bookmark-card pinned" : "bookmark-card"}>
      <div className="bookmark-card-heading">
        <LocalBookmarkIcon url={bookmark.url} src={bookmark.faviconUrl} className="bookmark-favicon"
          fallback={<span className="bookmark-favicon-fallback">{domain.slice(0, 1).toUpperCase()}</span>} />
        <div className="bookmark-card-main">
          <div className="bookmark-domain">{domain}</div>
          <h2 title={bookmark.title}>{bookmark.title}</h2>
        </div>
        <button
          type="button"
          className={isPinned ? "icon-button pin-button active" : "icon-button pin-button"}
          aria-label={isPinned ? `取消置顶 ${bookmark.title}` : `置顶 ${bookmark.title}`}
          aria-pressed={isPinned}
          title={isPinned ? "取消置顶" : "置顶为常用书签"}
          onClick={() => onTogglePin(bookmark)}
        >
          <Pin aria-hidden="true" size={14} />
        </button>
      </div>
      {bookmark.description && <p>{bookmark.description}</p>}
      <div className="bookmark-card-meta">
        {folderPath && (
          <FolderPathBadge
            folderPath={folderPath}
            onClick={bookmark.folderId ? () => onSelectFolder(bookmark.folderId!) : undefined}
          />
        )}
        {visibleTags.map((tag) => <span key={tag} className="bookmark-tag">{tag}</span>)}
        {overflowTagCount > 0 && <span className="bookmark-tag-overflow">+{overflowTagCount}</span>}
      </div>
      <div className="bookmark-card-actions">
        <div className="bookmark-card-quick-actions">
          <button type="button" className="bookmark-action-button primary" title={bookmark.url} onClick={() => onOpen(bookmark)} aria-label={`打开 ${bookmark.title}`}>
            <ExternalLink aria-hidden="true" size={14} />打开网页
          </button>
          <button type="button" className={copied ? "bookmark-action-button copied" : "bookmark-action-button"} onClick={() => onCopy(bookmark)} aria-label={`复制 ${bookmark.title} 的链接`}>
            {copied ? <Check aria-hidden="true" size={14} /> : <Clipboard aria-hidden="true" size={14} />}{copied ? "已复制" : "复制链接"}
          </button>
        </div>
        <div className="bookmark-card-manage-actions">
          <button type="button" className="icon-button" onClick={() => onRefresh(bookmark)} aria-label={`更新 ${bookmark.title}`} title="重新读取网页信息"><RefreshCw aria-hidden="true" size={15} /></button>
          <button type="button" className="icon-button" onClick={() => onEdit(bookmark)} aria-label={`编辑 ${bookmark.title}`}><Pencil aria-hidden="true" size={15} /></button>
          <button type="button" className="icon-button danger" onClick={() => onDelete(bookmark)} aria-label={`删除 ${bookmark.title}`}><Trash2 aria-hidden="true" size={15} /></button>
        </div>
      </div>
    </article>
  );
}

function FolderTreeNode({
  folder, childrenByParent, counts, expandedIds, selectedId, draggedItem, dropTargetId,
  onToggle, onSelect, onContextMenu, onPointerDown, onPointerMove, onPointerUp, onPointerCancel,
}: {
  folder: BookmarkFolder;
  childrenByParent: ReadonlyMap<string | null, BookmarkFolder[]>;
  counts: ReadonlyMap<string, number>;
  expandedIds: Set<string>;
  selectedId: string;
  draggedItem: DragItem | null;
  dropTargetId: string | null;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, folder: BookmarkFolder) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>, item: DragItem) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
}) {
  const children = childrenByParent.get(folder.id) ?? [];
  const expanded = expandedIds.has(folder.id);
  const rowClasses = [
    "bookmark-folder-tree-row",
    selectedId === folder.id ? "selected" : "",
    dropTargetId === folder.id ? "drop-target" : "",
    draggedItem?.kind === "folder" && draggedItem.id === folder.id ? "dragging" : "",
  ].filter(Boolean).join(" ");
  return (
    <div className="bookmark-folder-tree-node">
      <div className={rowClasses} data-folder-drop-id={folder.id}
        onContextMenu={(event) => onContextMenu(event, folder)}>
        {children.length > 0 ? (
          <button type="button" className="folder-disclosure" aria-expanded={expanded}
            aria-label={`${expanded ? "收起" : "展开"}文件夹 ${folder.name}`} onClick={() => onToggle(folder.id)}>
            {expanded ? <ChevronDown aria-hidden="true" size={14} /> : <ChevronRight aria-hidden="true" size={14} />}
          </button>
        ) : <span className="folder-disclosure-spacer" />}
        <button type="button" className="folder-tree-select"
          onPointerDown={(event) => onPointerDown(event, { kind: "folder", id: folder.id })}
          onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
          onClick={() => onSelect(folder.id)} aria-label={`查看文件夹 ${folder.name}`} title="拖动到其他文件夹以调整层级">
          {expanded ? <FolderOpen aria-hidden="true" size={16} /> : <Folder aria-hidden="true" size={16} />}
          <span>{folder.name}</span><small>{counts.get(folder.id) ?? 0}</small>
        </button>
      </div>
      {expanded && children.length > 0 && <div className="bookmark-folder-tree-children">
        {children.map((child) => <FolderTreeNode key={child.id} folder={child} childrenByParent={childrenByParent}
          counts={counts} expandedIds={expandedIds} selectedId={selectedId} draggedItem={draggedItem} dropTargetId={dropTargetId}
          onToggle={onToggle} onSelect={onSelect} onContextMenu={onContextMenu}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} />)}
      </div>}
    </div>
  );
}

function FolderBookmarkRow({ bookmark, folderBadge, copied, dragging, onOpen, onCopy, onTogglePin, onEdit, onRefresh, onDelete, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }: Omit<BookmarkCardProps, "folderPath" | "onSelectFolder"> & {
  folderBadge?: string;
  dragging: boolean;
  onPointerDown: (event: PointerEvent<HTMLElement>, item: DragItem) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
}) {
  return (
    <article className={dragging ? "bookmark-folder-link-row dragging" : "bookmark-folder-link-row"}
      onPointerDown={(event) => onPointerDown(event, { kind: "bookmark", id: bookmark.id })}
      onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
      aria-label={`拖动书签 ${bookmark.title}`} title="拖动到文件夹以移动书签">
      <button type="button" className="bookmark-folder-link-main" onClick={() => onOpen(bookmark)} aria-label={`打开书签 ${bookmark.title}`}>
        <LocalBookmarkIcon url={bookmark.url} src={bookmark.faviconUrl}
          fallback={<span className="bookmark-folder-link-fallback">{bookmarkHostname(bookmark.url).slice(0, 1).toUpperCase()}</span>} />
        <span className="bookmark-folder-link-title">{bookmark.title}</span>
        {folderBadge && <small className="bookmark-folder-row-path" title={folderBadge}>{folderBadge}</small>}
      </button>
      <div className="bookmark-folder-link-actions">
        <button type="button" className={bookmark.pinnedAt ? "icon-button pin-button active" : "icon-button pin-button"} onClick={() => onTogglePin(bookmark)} aria-label={bookmark.pinnedAt ? `取消置顶 ${bookmark.title}` : `置顶 ${bookmark.title}`} aria-pressed={Boolean(bookmark.pinnedAt)}>
          <Pin aria-hidden="true" size={14} />
        </button>
        <button type="button" className={copied ? "icon-button copied" : "icon-button"} onClick={() => onCopy(bookmark)} aria-label={`复制 ${bookmark.title} 的链接`}>
          {copied ? <Check aria-hidden="true" size={15} /> : <Clipboard aria-hidden="true" size={15} />}
        </button>
        <button type="button" className="icon-button" onClick={() => onRefresh(bookmark)} aria-label={`更新 ${bookmark.title}`} title="重新读取网页信息"><RefreshCw aria-hidden="true" size={15} /></button>
          <button type="button" className="icon-button" onClick={() => onEdit(bookmark)} aria-label={`编辑 ${bookmark.title}`}><Pencil aria-hidden="true" size={15} /></button>
        <button type="button" className="icon-button danger" onClick={() => onDelete(bookmark)} aria-label={`删除 ${bookmark.title}`}><Trash2 aria-hidden="true" size={15} /></button>
      </div>
    </article>
  );
}

function useBookmarkDialog(open: boolean, busy: boolean, close: () => void, returnTo?: React.RefObject<HTMLButtonElement | null>) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const opener = returnTo?.current ?? document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open, returnTo]);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    if (busy) dialog.focus({ preventScroll: true });
    else (dialog.querySelector<HTMLElement>('[role="alert"]') ?? dialog.querySelector("button"))?.focus();
  }, [open, busy]);
  return {
    ref, tabIndex: -1, "aria-busy": busy, "data-save-pending": busy || undefined,
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.nativeEvent.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busy) close();
      }
      if (event.key !== "Tab") return;
      if (busy) return event.preventDefault();
      const fields = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, input:enabled");
      const first = fields[0], last = fields[fields.length - 1];
      if (event.target === (event.shiftKey ? first : last) || !(event.target as HTMLElement).matches("button,input")) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    },
  };
}

export function BookmarksPage() {
  const repository = useBookmarksStore();
  const { preference: browserPreference } = useBrowserPreference();
  const [routeParams, setRouteParams] = useSearchParams();
  const routeBookmarkId = routeParams.get("edit");
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [folders, setFolders] = useState<BookmarkFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [finding, setFinding] = useState(false);
  const [search, setSearch] = useSessionState("fangcun:bookmarks:search", "");
  const [folderFilter, setFolderFilter] = useSessionState("fangcun:bookmarks:folder", "");
  const [tagFilter, setTagFilter] = useSessionState("fangcun:bookmarks:tag", "");
  const [storedSort, setSort] = useSessionState<BookmarkSort>("fangcun:bookmarks:sort", "updated-desc");
  const sort: BookmarkSort = ["updated-desc", "created-desc", "created-asc", "title-asc", "title-desc", "domain-asc"].includes(storedSort)
    ? storedSort
    : "updated-desc";
  const [editor, setEditor] = useState<Bookmark | "new" | null>(null);
  const [newBookmarkFolderId, setNewBookmarkFolderId] = useState<string | undefined>();
  const [createdUrl, setCreatedUrl] = useState("");
  const [storedView, setView] = useSessionState<"links" | "folders">("fangcun:bookmarks:view", "links");
  const [density, setDensity] = useSessionState("fangcun:bookmarks:density", "list");
  const compact = density !== "cards";
  const BookmarkItem = compact ? BookmarkRow : BookmarkCard;
  const unfiled = folderFilter === ROOT_DROP_TARGET;
  const view = storedView === "folders" ? "folders" : "links";
  const [selectedFolderId, setSelectedFolderId] = useSessionState("fangcun:bookmarks:folder-selection", "");
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set());
  const [refreshEditor, setRefreshEditor] = useState(false);
  const refreshBookmark = (bookmark: Bookmark) => { setRefreshEditor(true); setEditor(bookmark); };
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<BookmarkImportPreview | null>(null);
  const [deferredImport, setDeferredImport] = useState<BookmarkImportPreview | null>(null);
  const [importStrategy, setImportStrategy] = useState<BookmarkImportStrategy>("skip");
  const [enrichAfterImport, setEnrichAfterImport] = useState<ImportEnrichment>("local");
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [enrichingImport, setEnrichingImport] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [importError, setImportError] = useState("");
  const [readingImport, setReadingImport] = useState(false);
  const [importedUrls, setImportedUrls] = useState<Set<string>>(new Set());
  const [onlyImported, setOnlyImported] = useState(false);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 2400);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const [draggedItem, setDraggedItem] = useState<DragItem | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [folderDeleteRequest, setFolderDeleteRequest] = useState<FolderDeleteRequest | null>(null);
  const [folderDeleteConfirmed, setFolderDeleteConfirmed] = useState(false);
  const [deletingFolder, setDeletingFolder] = useState(false);
  const [folderContextMenu, setFolderContextMenu] = useState<FolderContextMenu | null>(null);
  const [folderNameDraft, setFolderNameDraft] = useState("");
  const [contextMenuError, setContextMenuError] = useState("");
  const [savingFolder, setSavingFolder] = useState(false);
  const [confirmingFolder, setConfirmingFolder] = useState(false);
  const folderBusy = savingFolder || confirmingFolder;
  const editingFolder = !!folderContextMenu && folderContextMenu.mode !== "menu";
  const folderDirty = folderNameDraft !== (folderContextMenu?.mode === "rename" ? folderContextMenu.folderName : "");
  const importInput = useRef<HTMLInputElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const [modalError, setModalError] = useState("");
  const closeImportPreview = useCallback(() => {
    setImportPreview(null);
    setModalError("");
    setEnrichAfterImport("local");
  }, []);
  const importDialog = useBookmarkDialog(!!importPreview, importing, closeImportPreview, importButton);
  const deleteDialog = useBookmarkDialog(!!folderDeleteRequest, deletingFolder, () => setFolderDeleteRequest(null));
  const pointerDrag = useRef<PointerDragSession | null>(null);
  const suppressDragClick = useRef(false);
  const loadMoreCards = useRef<HTMLButtonElement>(null);
  const handledRouteBookmarkId = useRef<string | null>(null);
  const folderContextMenuRef = useRef<HTMLDivElement>(null);
  const folderNameDialog = useRef<HTMLDialogElement>(null);
  const [visibleCardCount, setVisibleCardCount] = useState(BOOKMARK_CARD_BATCH_SIZE);

  const clearBookmarkRoute = useCallback(() => {
    if (!routeBookmarkId) return;
    const nextParams = new URLSearchParams(routeParams);
    nextParams.delete("edit");
    setRouteParams(nextParams, { replace: true });
  }, [routeBookmarkId, routeParams, setRouteParams]);

  const closeBookmarkEditor = useCallback(() => {
    setEditor(null);
    setNewBookmarkFolderId(undefined);
    setRefreshEditor(false);
    clearBookmarkRoute();
  }, [clearBookmarkRoute]);

  const load = useCallback(async (): Promise<Bookmark[] | null> => {
    setLoading(true);
    setLoadError("");
    try {
      const [nextBookmarks, nextFolders] = await Promise.all([
        repository.listBookmarks(),
        repository.listFolders(),
      ]);
      setBookmarks(nextBookmarks);
      setFolders(nextFolders);
      setTagFilter((tag) => tag && nextBookmarks.some((bookmark) => bookmark.tags.includes(tag)) ? tag : "");
      return nextBookmarks;
    } catch {
      setLoadError("无法读取本地书签，请重试");
      return null;
    } finally {
      setLoading(false);
    }
  }, [repository, setTagFilter]);

  const bookmarksById = useMemo(() => {
    const map = new Map<string, Bookmark>();
    for (const bookmark of bookmarks) map.set(bookmark.id, bookmark);
    return map;
  }, [bookmarks]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!routeBookmarkId) {
      handledRouteBookmarkId.current = null;
      return;
    }
    if (loading || loadError || handledRouteBookmarkId.current === routeBookmarkId) return;
    handledRouteBookmarkId.current = routeBookmarkId;
    const target = bookmarksById.get(routeBookmarkId);
    if (target) setEditor(target);
    else setLoadError("没有找到所选书签");
  }, [bookmarksById, loading, loadError, routeBookmarkId]);
  useEffect(() => {
    const openEditor = () => setEditor("new");
    window.addEventListener("fangcun:quick-add", openEditor);
    return () => window.removeEventListener("fangcun:quick-add", openEditor);
  }, []);

  const closeFolderContextMenu = useCallback(() => {
    setFolderContextMenu(null);
    setFolderNameDraft("");
    setContextMenuError("");
  }, []);

  const requestCloseFolder = async () => {
    if (folderBusy) return;
    if (folderDirty) {
      setConfirmingFolder(true);
      const discard = await confirmAction("放弃未保存的文件夹名称？");
      setConfirmingFolder(false);
      if (!discard) return;
    }
    closeFolderContextMenu();
  };

  // A name draft must outlive the transient menu, even on window blur or resize.
  useLayoutEffect(() => {
    if (!editingFolder) return;
    const dialog = folderNameDialog.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [editingFolder]);

  useLayoutEffect(() => {
    if (editingFolder && !folderBusy) folderNameDialog.current?.querySelector("input")?.focus();
  }, [editingFolder, folderBusy]);

  useEffect(() => {
    if (folderContextMenu?.mode !== "menu") return;
    const closeOnOutsidePointer = (event: globalThis.PointerEvent) => {
      if (!folderContextMenuRef.current?.contains(event.target as Node)) closeFolderContextMenu();
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeFolderContextMenu();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("blur", closeFolderContextMenu);
    window.addEventListener("resize", closeFolderContextMenu);
    window.addEventListener("scroll", closeFolderContextMenu, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("blur", closeFolderContextMenu);
      window.removeEventListener("resize", closeFolderContextMenu);
      window.removeEventListener("scroll", closeFolderContextMenu, true);
    };
  }, [closeFolderContextMenu, folderContextMenu]);

  const tags = useMemo(() => {
    const unique = new Set<string>();
    for (const bookmark of bookmarks) {
      for (const tag of bookmark.tags) unique.add(tag);
    }
    return [...unique].sort(ZH_COLLATOR.compare);
  }, [bookmarks]);
  const hasTags = tags.length > 0;
  const folderPaths = useMemo(() => folderPathById(folders), [folders]);
  const foldersById = useMemo(() => {
    const map = new Map<string, BookmarkFolder>();
    for (const folder of folders) map.set(folder.id, folder);
    return map;
  }, [folders]);
  const childrenByParent = useMemo(() => groupFoldersByParent(folders), [folders]);
  const activeFolderId = useMemo(() => {
    if (selectedFolderId && foldersById.has(selectedFolderId)) return selectedFolderId;
    if (folderFilter && foldersById.has(folderFilter)) return folderFilter;
    return "";
  }, [folderFilter, foldersById, selectedFolderId]);
  const expandAncestorsOf = useCallback((folderId: string) => {
    if (!folderId) return;
    const ancestors: string[] = [];
    const seen = new Set<string>();
    let cursor = foldersById.get(folderId)?.parentId ?? null;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      ancestors.push(cursor);
      cursor = foldersById.get(cursor)?.parentId ?? null;
    }
    if (ancestors.length > 0) {
      setExpandedFolderIds((current) => {
        const next = new Set(current);
        ancestors.forEach((id) => next.add(id));
        return next;
      });
    }
  }, [foldersById]);
  const syncFolderSelection = useCallback((nextId: string) => {
    setFolderFilter(nextId);
    setSelectedFolderId(nextId === ROOT_DROP_TARGET ? "" : nextId);
    if (nextId) expandAncestorsOf(nextId);
  }, [expandAncestorsOf, setFolderFilter, setSelectedFolderId]);
  const reviewImport = useCallback(async (preview: BookmarkImportPreview) => {
    // A user can start editing while a large file is being read. Don't cover their dialog.
    const existingCount = await repository.countExistingBookmarks(
      preview.bookmarks.map((bookmark) => bookmark.normalizedUrl),
    );
    if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) {
      setDeferredImport(preview);
      return;
    }
    setDeferredImport(null);
    setModalError("");
    setImportPreview({ ...preview, existingCount });
    setImportStrategy("skip");
    setEnrichAfterImport("local");
  }, [repository]);

  const chooseImportFile = useCallback(async (file?: File, resume?: BookmarkImportPreview) => {
    // A routed click has already lost WebKit's user gesture by the time this page mounts.
    if (!resume && !file && !isTauri()) {
      importInput.current?.click();
      return;
    }
    setReadingImport(true);
    try {
      if (resume) {
        setImportError("");
        await reviewImport(resume);
        return;
      }
      let html: string;
      if (file) {
        html = await file.text();
      } else {
        const source = await open({
          title: "导入浏览器书签", multiple: false, directory: false,
          filters: [{ name: "浏览器书签", extensions: ["html", "htm"] }],
        });
        if (!source || Array.isArray(source)) return;
        html = new TextDecoder().decode(await readFile(source));
      }
      setImportNotice("");
      setImportError("");
      setDeferredImport(null);
      let preview: BookmarkImportPreview;
      try {
        preview = parseBookmarkHtml(html);
      } catch {
        setImportError("没有找到书签列表，请选择浏览器导出的 HTML 文件");
        return;
      }
      await reviewImport(preview);
    } catch {
      setImportError("无法读取书签文件或检查资料库，请重新选择文件");
    } finally {
      setReadingImport(false);
      if (importInput.current) importInput.current.value = "";
    }
  }, [reviewImport]);

  const wasReading = useRef(false);
  useLayoutEffect(() => {
    if (wasReading.current && !readingImport && !importPreview && document.activeElement === document.body
        && !document.querySelector('[role="dialog"], dialog[open]')) importButton.current?.focus();
    wasReading.current = readingImport;
  }, [readingImport, importPreview]);

  const handledAction = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    if (handledAction.current === routeParams) return;
    if (routeParams.has("unfiled") || routeParams.has("q")) {
      setOnlyImported(false);
      setSearch(routeParams.get("q") ?? "");
      setTagFilter("");
      setView("links");
      syncFolderSelection(routeParams.has("unfiled") ? ROOT_DROP_TARGET : "");
    } else if (routeParams.has("new")) {
      if (loading) return;
      setEditor("new");
    } else if (routeParams.has("import")) {
      if (!readingImport && !enrichingImport) void chooseImportFile();
    } else return;
    handledAction.current = routeParams;
    setRouteParams({}, { replace: true });
  }, [routeParams, setRouteParams, setSearch, setTagFilter, setView, syncFolderSelection, loading, readingImport, enrichingImport, chooseImportFile]);

  const descendantFolderIds = useMemo(
    () => (activeFolderId ? collectDescendantFolderIds(activeFolderId, childrenByParent) : null),
    [activeFolderId, childrenByParent],
  );

  const sortBookmarks = useCallback((items: Bookmark[]) => {
    const titleCompare = (left: Bookmark, right: Bookmark) => TITLE_COLLATOR.compare(left.title, right.title);
    if (sort === "domain-asc") {
      const domains = new Map<Bookmark, string>();
      for (const item of items) domains.set(item, bookmarkHostname(item.url));
      return [...items].sort((left, right) =>
        DOMAIN_COLLATOR.compare(domains.get(left) ?? "", domains.get(right) ?? "") || titleCompare(left, right),
      );
    }
    return [...items].sort((left, right) => {
      switch (sort) {
        case "created-desc": return compareIsoTimestamp(right.createdAt, left.createdAt) || titleCompare(left, right);
        case "created-asc": return compareIsoTimestamp(left.createdAt, right.createdAt) || titleCompare(left, right);
        case "title-asc": return titleCompare(left, right);
        case "title-desc": return titleCompare(right, left);
        default: return compareIsoTimestamp(right.updatedAt, left.updatedAt) || titleCompare(left, right);
      }
    });
  }, [sort]);
  const sortedBookmarks = useMemo(() => sortBookmarks(bookmarks), [bookmarks, sortBookmarks]);
  const hasQueryFilter = Boolean(search.trim() || tagFilter || unfiled || onlyImported);
  const sortedQueryBookmarks = useMemo(() => {
    if (!hasQueryFilter) return sortedBookmarks;
    const needle = search.trim().toLocaleLowerCase();
    return sortedBookmarks.filter((bookmark) => {
      if (unfiled && bookmark.folderId) return false;
      if (onlyImported && !importedUrls.has(bookmark.normalizedUrl)) return false;
      if (tagFilter && !bookmark.tags.includes(tagFilter)) return false;
      if (!needle) return true;
      if (bookmark.title.toLocaleLowerCase().includes(needle)) return true;
      if (bookmark.description.toLocaleLowerCase().includes(needle)) return true;
      if (bookmark.url.toLocaleLowerCase().includes(needle)) return true;
      if (bookmark.folderName && bookmark.folderName.toLocaleLowerCase().includes(needle)) return true;
      if (bookmark.folderId) {
        const folderPath = folderPaths.get(bookmark.folderId);
        if (folderPath && folderPath.toLocaleLowerCase().includes(needle)) return true;
      }
      for (const tag of bookmark.tags) {
        if (tag.toLocaleLowerCase().includes(needle)) return true;
      }
      return false;
    });
  }, [folderPaths, hasQueryFilter, importedUrls, onlyImported, search, sortedBookmarks, tagFilter, unfiled]);
  const sortedVisibleBookmarks = useMemo(() => {
    if (!descendantFolderIds) return sortedQueryBookmarks;
    return sortedQueryBookmarks.filter(
      (bookmark) => bookmark.folderId !== null && descendantFolderIds.has(bookmark.folderId),
    );
  }, [descendantFolderIds, sortedQueryBookmarks]);
  const visibleBookmarks = sortedVisibleBookmarks;
  const createdBookmark = createdUrl && bookmarks.find((item) => item.normalizedUrl === createdUrl);
  useEffect(() => { setCreatedUrl(""); }, [search, tagFilter, folderFilter, onlyImported]);

  const bookmarksByFolder = useMemo(
    () => (view === "folders" ? groupBookmarksByFolder(sortedQueryBookmarks) : EMPTY_BOOKMARKS_BY_FOLDER),
    [sortedQueryBookmarks, view],
  );
  const folderBookmarkCounts = useMemo(
    () => (view === "folders"
      ? computeFolderBookmarkCounts(folders, childrenByParent, bookmarksByFolder)
      : EMPTY_FOLDER_COUNTS),
    [bookmarksByFolder, childrenByParent, folders, view],
  );
  const activeFolder = activeFolderId ? foldersById.get(activeFolderId) ?? null : null;
  const activeFolderTrail = useMemo(() => {
    const trail: BookmarkFolder[] = [];
    const visited = new Set<string>();
    let folder = activeFolder;
    while (folder && !visited.has(folder.id)) {
      visited.add(folder.id);
      trail.unshift(folder);
      folder = folder.parentId ? foldersById.get(folder.parentId) ?? null : null;
    }
    return trail;
  }, [activeFolder, foldersById]);
  const folderViewFolders = useMemo(() => {
    if (view !== "folders") return EMPTY_FOLDERS;
    const directChildren = childrenByParent.get(activeFolderId || null) ?? EMPTY_FOLDERS;
    if (!hasQueryFilter) return directChildren;
    return directChildren.filter((folder) => (folderBookmarkCounts.get(folder.id) ?? 0) > 0);
  }, [activeFolderId, childrenByParent, folderBookmarkCounts, hasQueryFilter, view]);
  const folderViewBookmarks = useMemo(() => {
    if (view !== "folders") return EMPTY_BOOKMARKS;
    return hasQueryFilter ? sortedVisibleBookmarks : (bookmarksByFolder.get(activeFolderId || null) ?? EMPTY_BOOKMARKS);
  }, [activeFolderId, bookmarksByFolder, hasQueryFilter, sortedVisibleBookmarks, view]);

  const renderedBookmarks = useMemo(
    () => (view === "links" ? sortedVisibleBookmarks.slice(0, visibleCardCount) : EMPTY_BOOKMARKS),
    [sortedVisibleBookmarks, view, visibleCardCount],
  );
  const remainingBookmarkCount = view === "links"
    ? Math.max(sortedVisibleBookmarks.length - renderedBookmarks.length, 0)
    : 0;
  const renderedFolderBookmarks = useMemo(
    () => (view === "folders" ? folderViewBookmarks.slice(0, visibleCardCount) : EMPTY_BOOKMARKS),
    [folderViewBookmarks, view, visibleCardCount],
  );
  const remainingFolderBookmarkCount = view === "folders"
    ? Math.max(folderViewBookmarks.length - renderedFolderBookmarks.length, 0)
    : 0;
  const activeRemainingBookmarkCount = view === "folders" ? remainingFolderBookmarkCount : remainingBookmarkCount;

  useEffect(() => {
    setVisibleCardCount(BOOKMARK_CARD_BATCH_SIZE);
  }, [activeFolderId, search, sort, tagFilter, unfiled, onlyImported, view]);

  useEffect(() => {
    const target = loadMoreCards.current;
    if (!target || activeRemainingBookmarkCount === 0 || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCardCount((count) => count + BOOKMARK_CARD_BATCH_SIZE);
      }
    }, { rootMargin: "500px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [activeRemainingBookmarkCount, view]);

  const toggleFolder = (id: string) => {
    setExpandedFolderIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectFolder = (id: string) => {
    if (suppressDragClick.current) return;
    syncFolderSelection(id);
  };

  const canDropItem = (item: DragItem, targetFolderId: string | null): boolean => {
    if (item.kind === "bookmark") {
      const bookmark = bookmarksById.get(item.id);
      return bookmark !== undefined && bookmark.folderId !== targetFolderId;
    }
    const source = foldersById.get(item.id);
    if (!source || source.id === targetFolderId || source.parentId === targetFolderId) return false;
    const visited = new Set<string>();
    let cursor = targetFolderId;
    while (cursor && !visited.has(cursor)) {
      if (cursor === source.id) return false;
      visited.add(cursor);
      cursor = foldersById.get(cursor)?.parentId ?? null;
    }
    return true;
  };

  const finishDrag = () => {
    pointerDrag.current = null;
    setDraggedItem(null);
    setDropTargetId(null);
  };

  const moveDraggedItem = async (item: DragItem, targetFolderId: string | null) => {
    if (!canDropItem(item, targetFolderId)) return;
    try {
      if (item.kind === "folder") await repository.moveFolder(item.id, targetFolderId);
      else await repository.moveBookmark(item.id, targetFolderId);
      if (targetFolderId) setExpandedFolderIds((current) => new Set(current).add(targetFolderId));
      await load();
    } catch {
      setLoadError(item.kind === "folder" ? "无法移动文件夹，请检查目标层级后重试" : "无法移动书签，请重试");
    }
  };

  const pointerTargetFolder = (clientX: number, clientY: number): string | null | undefined => {
    const target = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-folder-drop-id]");
    const targetId = target?.dataset.folderDropId;
    if (!targetId) return undefined;
    return targetId === ROOT_DROP_TARGET ? null : targetId;
  };

  const beginPointerDrag = (event: PointerEvent<HTMLElement>, item: DragItem) => {
    if (event.button !== 0 || (event.target as Element).closest(".bookmark-folder-link-actions")) return;
    pointerDrag.current = {
      item,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
  };

  const movePointerDrag = (event: PointerEvent<HTMLElement>) => {
    const session = pointerDrag.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (!session.active && Math.hypot(event.clientX - session.startX, event.clientY - session.startY) < 6) return;
    if (!session.active) {
      session.active = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDraggedItem(session.item);
    }
    event.preventDefault();
    const targetFolderId = pointerTargetFolder(event.clientX, event.clientY);
    setDropTargetId(targetFolderId !== undefined && canDropItem(session.item, targetFolderId)
      ? targetFolderId ?? ROOT_DROP_TARGET
      : null);
  };

  const endPointerDrag = (event: PointerEvent<HTMLElement>) => {
    const session = pointerDrag.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    if (!session.active) {
      pointerDrag.current = null;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const targetFolderId = pointerTargetFolder(event.clientX, event.clientY);
    suppressDragClick.current = true;
    window.setTimeout(() => { suppressDragClick.current = false; }, 0);
    finishDrag();
    if (targetFolderId !== undefined) void moveDraggedItem(session.item, targetFolderId);
  };

  const saveBookmark = async (input: BookmarkInput) => {
    if (editor !== "new" && editor) await repository.updateBookmark(editor.id, input);
    else await repository.createBookmark(input);
    await load();
    setCreatedUrl(editor === "new" ? normalizeBookmarkUrl(input.url) : "");
    closeBookmarkEditor();
  };

  const deleteBookmark = async (bookmark: Bookmark) => {
    if (!await confirmAction(`删除书签“${bookmark.title}”？此操作无法撤销。`)) return;
    try {
      await repository.deleteBookmark(bookmark.id);
      setFeedback("已删除书签");
      await load();
    } catch {
      setLoadError("删除书签失败，请重试");
    }
  };

  const requestFolderDeletion = (folderId: string) => {
    const folder = foldersById.get(folderId);
    if (!folder) return;
    const descendantIds = collectDescendantFolderIds(folder.id, childrenByParent);
    let bookmarkCount = 0;
    for (const bookmark of bookmarks) {
      if (bookmark.folderId && descendantIds.has(bookmark.folderId)) bookmarkCount += 1;
    }
    setFolderDeleteConfirmed(false);
    setModalError("");
    setFolderDeleteRequest({
      id: folder.id,
      path: folderPaths.get(folder.id) ?? folder.name,
      parentId: folder.parentId,
      descendantIds,
      childCount: Math.max(descendantIds.size - 1, 0),
      bookmarkCount,
    });
  };

  const openFolderContextMenu = (event: MouseEvent<HTMLElement>, folder: BookmarkFolder | null) => {
    event.preventDefault();
    event.stopPropagation();
    finishDrag();
    syncFolderSelection(folder?.id ?? "");
    setFolderNameDraft("");
    setContextMenuError("");
    setFolderContextMenu({
      folderId: folder?.id ?? null,
      folderName: folder?.name ?? "全部书签",
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 250)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 230)),
      mode: "menu",
    });
  };

  const saveContextFolder = async (event: FormEvent) => {
    event.preventDefault();
    if (!folderContextMenu || folderContextMenu.mode === "menu" || folderBusy) return;
    const name = folderNameDraft.trim();
    if (!name) {
      setContextMenuError("请输入文件夹名称");
      return;
    }
    setSavingFolder(true);
    setContextMenuError("");
    try {
      if (folderContextMenu.mode === "rename") {
        if (!folderContextMenu.folderId) throw new Error("要重命名的文件夹不存在");
        await repository.renameFolder(folderContextMenu.folderId, name);
      } else {
        const id = await repository.createFolder(name, folderContextMenu.folderId);
        if (folderContextMenu.folderId) {
          setExpandedFolderIds((current) => new Set(current).add(folderContextMenu.folderId as string));
        }
        syncFolderSelection(id);
      }
      closeFolderContextMenu();
      await load();
    } catch (error) {
      setContextMenuError(error instanceof Error ? error.message : "无法保存文件夹名称，请重试");
    } finally {
      setSavingFolder(false);
    }
  };

  const handleContextMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    items[(currentIndex + direction + items.length) % items.length]?.focus();
  };

  const deleteFolder = async () => {
    if (!folderDeleteRequest || deletingFolder) return;
    const hasContents = folderDeleteRequest.childCount > 0 || folderDeleteRequest.bookmarkCount > 0;
    if (hasContents && !folderDeleteConfirmed) return;
    setDeletingFolder(true);
    setModalError("");
    try {
      await repository.deleteFolder(folderDeleteRequest.id);
      const deletedIds = folderDeleteRequest.descendantIds;
      const nextParentId = folderDeleteRequest.parentId ?? "";
      syncFolderSelection(nextParentId);
      setExpandedFolderIds((current) => {
        const next = new Set(current);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      setFolderDeleteRequest(null);
      await load();
    } catch {
      setModalError("无法删除文件夹，请重试");
    } finally {
      setDeletingFolder(false);
    }
  };

  const openBookmark = (bookmark: Bookmark) => {
    if (suppressDragClick.current) return;
    void openExternalUrl(bookmark.url, browserPreference)
      .catch(() => setLoadError("无法使用所选浏览器打开这个网址"));
  };

  const copyBookmark = async (bookmark: Bookmark) => {
    try {
      await navigator.clipboard.writeText(bookmark.url);
      setCopiedId(bookmark.id);
    } catch {
      setLoadError("无法复制书签链接");
    }
  };

  const existingImportCount = importPreview
    ? Math.min(importPreview.existingCount, importPreview.bookmarks.length)
    : 0;
  const newImportCount = importPreview
    ? Math.max(importPreview.bookmarks.length - existingImportCount, 0)
    : 0;
  const importTargetCount = importPreview
    ? (importStrategy === "fill" ? importPreview.bookmarks.length : newImportCount)
    : 0;

  const selectImportStrategy = (strategy: BookmarkImportStrategy) => {
    setImportStrategy(strategy);
    setModalError("");
    if (strategy === "skip" && newImportCount === 0) {
      setEnrichAfterImport("local");
    }
  };

  const reselectImportFile = () => {
    if (importing || readingImport || enrichingImport) return;
    closeImportPreview();
    void chooseImportFile();
  };

  const enrichImportedBookmarks = async (
    targets: { id: string; url: string }[],
    importSummary: string,
    mode: "web" | BookmarkRecipient,
    currentBookmarks: Bookmark[] = bookmarks,
  ) => {
    setEnrichingImport(true);
    const hasDescription = new Set<string>();
    for (const item of currentBookmarks) {
      if (item.description.trim()) hasDescription.add(item.id);
    }
    const showProgress = (completed: number) =>
      setImportNotice(`${importSummary}。正在补全简介与图标地址 ${completed}/${targets.length}…`);
    showProgress(0);
    let enriched = 0;
    let failed = 0;
    let fallback = 0;
    for (let index = 0; index < targets.length; index += 3) {
      const batch = targets.slice(index, index + 3);
      const results = await Promise.all(batch.map(async (target) => {
        try {
          const metadata = mode === "web" || hasDescription.has(target.id)
            ? await fetchBookmarkMetadata(target.url)
            : await fetchImportBookmarkMetadata(target.url, mode);
          if (metadata.warning) fallback++;
          if (!metadata.description && !metadata.faviconUrl) return false;
          await repository.updateBookmarkMetadata(target.id, metadata.description, metadata.faviconUrl);
          return true;
        } catch {
          return false;
        }
      }));
      enriched += results.filter(Boolean).length;
      failed += results.filter((ok) => !ok).length;
      showProgress(index + batch.length);
    }
    await load();
    setImportNotice(
      `${importSummary}。标题保留 HTML 原文，已为 ${enriched} 条书签补全简介或图标地址`
      + (fallback ? `，${fallback} 条 AI 处理未完成，已改用网页原始资料` : "")
      + (failed ? `，${failed} 条未能补全` : ""),
    );
    setEnrichingImport(false);
  };

  const importBookmarks = async () => {
    if (!importPreview || importing || importTargetCount === 0) return;
    const enrichmentMode = enrichAfterImport;
    setModalError("");
    setImporting(true);
    try {
      const result = await repository.importBookmarks(importPreview.bookmarks, importStrategy);
      const summary = `已导入 ${result.importedCount} 条，更新 ${result.updatedCount} 条，跳过 ${result.skippedCount} 条`;
      const affected = new Set(importPreview.bookmarks.map((item) => item.normalizedUrl));
      if (importStrategy === "skip") {
        for (const item of bookmarks) affected.delete(item.normalizedUrl);
      }
      setImportedUrls(affected);
      setImportNotice(summary);
      closeImportPreview();
      const loadedBookmarks = await load();
      if (enrichmentMode !== "local" && result.enrichmentTargets.length > 0) {
        void enrichImportedBookmarks(result.enrichmentTargets, summary, enrichmentMode, loadedBookmarks ?? bookmarks);
      }
    } catch {
      setModalError("导入失败，未完整写入的内容已撤销，请重试");
    } finally {
      setImporting(false);
    }
  };

  const exportBookmarks = async () => {
    setExporting(true);
    setLoadError("");
    try {
      const date = localDateForFilename();
      const target = await save({
        defaultPath: `fangcun-bookmarks-${date}.html`,
        filters: [{ name: "浏览器书签", extensions: ["html"] }],
      });
      if (!target) return;
      await writeTextFile(target, buildBookmarkHtml(bookmarks, folders));
      setImportNotice(`已导出 ${bookmarks.length} 条书签`);
    } catch {
      setLoadError("导出书签失败，请重新选择保存位置后重试");
    } finally {
      setExporting(false);
    }
  };

  const filtering = Boolean(hasQueryFilter || activeFolderId);
  const pinnedBookmarks = useMemo(() => bookmarks
    .filter((bookmark) => Boolean(bookmark.pinnedAt))
    .sort((left, right) => compareIsoTimestamp(left.pinnedAt ?? "", right.pinnedAt ?? "")),
  [bookmarks]);

  const togglePinBookmark = async (bookmark: Bookmark) => {
    const nextPinned = !bookmark.pinnedAt;
    const nextPinnedAt = nextPinned ? new Date().toISOString() : null;
    const previous = bookmark.pinnedAt;
    setBookmarks((current) => current.map((item) => (
      item.id === bookmark.id ? { ...item, pinnedAt: nextPinnedAt } : item
    )));
    try {
      await repository.setBookmarkPinned?.(bookmark.id, nextPinned);
      setFeedback(nextPinned ? "已置顶书签" : "已取消置顶");
    } catch {
      setBookmarks((current) => current.map((item) => item.id === bookmark.id ? { ...item, pinnedAt: previous } : item));
      setLoadError("置顶状态没有保存，请重试");
    }
  };
  const importActionLabel = importing
    ? "正在导入…"
    : existingImportCount > 0 && importStrategy === "fill"
      ? newImportCount > 0
        ? `导入 ${newImportCount} 条并补全 ${existingImportCount} 条`
        : `补全 ${existingImportCount} 条已有书签`
      : newImportCount > 0
        ? `导入 ${newImportCount} 条书签`
        : "没有可导入的书签";
  const importActionDisabled = importing || !importPreview || importTargetCount === 0;

  return (
    <section className="bookmarks-page">
      <header className="bookmarks-header">
        <div className="bookmark-count-heading">
          <h1>书签</h1>
          {!loading && !loadError && visibleBookmarks.length > 0 && <span>{visibleBookmarks.length} 条资料</span>}
          {onlyImported && <span>本次导入</span>}
          {filtering && <button type="button" onClick={() => { setSearch(""); setTagFilter(""); syncFolderSelection(""); setOnlyImported(false); }}>清除筛选</button>}
        </div>
        <div className="bookmark-header-actions">
          {bookmarks.length > 0 && <FillSiteIcons items={visibleBookmarks} />}
          <input ref={importInput} hidden type="file" accept=".html,.htm,text/html" disabled={enrichingImport || readingImport}
            aria-label="选择 Bookmark HTML 文件" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void chooseImportFile(file);
            }} />
          <button type="button" ref={importButton} className="button-secondary" {...tip("import")} disabled={enrichingImport || readingImport} onClick={() => void chooseImportFile()}>
            <Upload aria-hidden="true" size={16} />{enrichingImport ? "正在补全…" : readingImport ? "正在读取…" : "导入 HTML"}
          </button>
          <button type="button" className="button-secondary" disabled={exporting || loading || (bookmarks.length === 0 && folders.length === 0)}
            onClick={() => void exportBookmarks()}>
            <Download aria-hidden="true" size={16} />{exporting ? "正在导出…" : "导出 HTML"}
          </button>
          <button type="button" className="button-primary" onClick={() => setEditor("new")}>
            <Plus aria-hidden="true" size={17} />添加书签
          </button>
        </div>
      </header>

      <SiteIconProgress />
      <div className="bookmark-toolbar">
        <label className="search-field" data-tour="bookmark-search">
          <Search aria-hidden="true" size={17} />
          <span className="sr-only">搜索书签</span>
          <input type="search" value={search} placeholder="搜索书签" title="搜索标题、网址、简介或标签"
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <button type="button" className="button-secondary" {...tip("finder")} aria-expanded={finding} onClick={() => setFinding(!finding)}>
          <Sparkles size={15} />智能寻签
        </button>
        <label className="filter-field">
          <Folder aria-hidden="true" size={16} />
          <span className="sr-only">按文件夹筛选</span>
          <select value={unfiled ? ROOT_DROP_TARGET : activeFolderId} onChange={(event) => { syncFolderSelection(event.target.value); if (event.target.value === ROOT_DROP_TARGET) setView("links"); }}>
            <option value="">全部文件夹</option>
            <option value={ROOT_DROP_TARGET}>未归档</option>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folderPaths.get(folder.id) ?? folder.name}</option>)}
          </select>
        </label>
        {hasTags && <label className="filter-field">
          <Tag aria-hidden="true" size={16} />
          <span className="sr-only">按标签筛选</span>
          <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
            <option value="">全部标签</option>
            {tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
          </select>
        </label>}
          <label className="bookmark-sort-field">
            <ArrowUpDown aria-hidden="true" size={14} />
            <span className="sr-only">书签排序</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as BookmarkSort)}>
              <option value="updated-desc">最近更新</option>
              <option value="created-desc">最近添加</option>
              <option value="created-asc">最早添加</option>
              <option value="title-asc">标题 A–Z</option>
              <option value="title-desc">标题 Z–A</option>
              <option value="domain-asc">网站域名</option>
            </select>
          </label>
        {view === "links" && <button type="button" className="button-secondary bookmark-density"
          aria-label={compact ? "切换到卡片视图" : "切换到列表视图"} title={compact ? "切换到卡片视图" : "切换到列表视图"}
          onClick={() => setDensity(compact ? "cards" : "list")}>
          {compact ? <LayoutGrid size={16} /> : <List size={16} />}
        </button>}
        <div className="view-toggle" aria-label="书签视图">
          <button type="button" className={view === "links" ? "active" : ""} aria-label="链接视图" aria-pressed={view === "links"} onClick={() => setView("links")}><List size={15} /><span>链接</span></button>
          <button type="button" className={view === "folders" ? "active" : ""} aria-label="文件夹视图" aria-pressed={view === "folders"} onClick={() => { if (unfiled) syncFolderSelection(""); setView("folders"); }}><Layers3 size={15} /><span>文件夹</span></button>
        </div>
      </div>
      {finding && <BookmarkFinder items={bookmarks} folders={folderPaths} initial={search} onOpen={openBookmark} />}
      {!editor && !feedback && filtering && createdBookmark && !visibleBookmarks.includes(createdBookmark) && <div role="status" className="app-notice library-saved-notice">
        已保存，当前筛选未显示
        <button type="button" onClick={() => { setEditor(createdBookmark); setCreatedUrl(""); }}>查看</button>
        <button type="button" aria-label="关闭保存提示" onClick={() => setCreatedUrl("")}><X size={14} /></button>
      </div>}

      {!loading && !filtering && (!compact || view === "folders") && pinnedBookmarks.length > 0 && (
        <section className="bookmark-pinned-strip" aria-label="常用置顶">
          <div className="bookmark-pinned-heading">
            <Pin aria-hidden="true" size={13} />
            <span>常用置顶</span>
            <small>{pinnedBookmarks.length}</small>
          </div>
          <div className="bookmark-pinned-grid">
            {pinnedBookmarks.map((bookmark) => (
              <div key={bookmark.id} className="bookmark-pinned-chip">
                <button
                  type="button"
                  className="bookmark-pinned-open"
                  title={bookmark.url}
                  onClick={() => openBookmark(bookmark)}
                >
                  <LocalBookmarkIcon url={bookmark.url} src={bookmark.faviconUrl}
                    fallback={<span className="bookmark-pinned-fallback">{bookmarkHostname(bookmark.url).slice(0, 1).toUpperCase()}</span>} />
                  <span>{bookmark.title}</span>
                </button>
                <button
                  type="button"
                  className="bookmark-pinned-unpin"
                  aria-label={`从置顶移除 ${bookmark.title}`}
                  title="取消置顶"
                  onClick={() => void togglePinBookmark(bookmark)}
                >
                  <X aria-hidden="true" size={12} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {loadError && (
        <div role="alert" className="inline-error">
          <span>{loadError}</span>
          <button type="button" onClick={() => void load()}>重试</button>
        </div>
      )}
      {importError && <div role="alert" className="inline-error">
        <span>{importError}</span>
        <button type="button" disabled={readingImport || enrichingImport} onClick={() => void chooseImportFile()}>重新选择</button>
      </div>}
      {deferredImport && <div role="status" className="import-notice">
        书签文件已读取，尚未导入。
        <button type="button" disabled={readingImport} onClick={() => void chooseImportFile(undefined, deferredImport)}>继续检查</button>
        <button type="button" disabled={readingImport} onClick={() => { setDeferredImport(null); importButton.current?.focus(); }}>取消导入</button>
      </div>}
      {importNotice && <div role="status" className="import-notice">
        {importNotice}
        {importedUrls.size > 0 && !onlyImported && importNotice.startsWith("已导入") && <button type="button" onClick={() => {
          setSearch(""); setTagFilter(""); syncFolderSelection(""); setView("links"); setOnlyImported(true);
        }}>查看本次导入</button>}
      </div>}
      {feedback && <div role="status" className="app-notice">{feedback}</div>}

      {loading ? (
        <p className="bookmark-status">正在整理书签…</p>
      ) : loadError && !bookmarks.length && !folders.length ? null : (view === "links" && visibleBookmarks.length === 0) || (view === "folders" && bookmarks.length === 0 && folders.length === 0) ? (
        <div className="bookmark-empty">
          <BookmarkIcon aria-hidden="true" size={26} />
          <h2>{filtering ? "没有符合条件的书签" : "这里还没有书签"}</h2>
          {!filtering && <button type="button" className="button-secondary" onClick={() => setEditor("new")}>添加第一条书签</button>}
        </div>
      ) : view === "folders" ? (
        <div className="bookmark-folder-view">
          <aside className="bookmark-folder-sidebar" aria-label="文件夹目录">
            <button type="button" className={[
              "bookmark-folder-root",
              !activeFolderId ? "selected" : "",
              dropTargetId === ROOT_DROP_TARGET ? "drop-target" : "",
            ].filter(Boolean).join(" ")}
              data-folder-drop-id={ROOT_DROP_TARGET}
              onContextMenu={(event) => openFolderContextMenu(event, null)}
              onClick={() => selectFolder("")} aria-label="查看全部书签" title="把项目拖到这里可移回根目录">
              <Layers3 aria-hidden="true" size={16} /><span>全部书签</span><small>{sortedQueryBookmarks.length}</small>
            </button>
            <div className="bookmark-folder-tree">
              {(childrenByParent.get(null) ?? []).map((folder) => <FolderTreeNode key={folder.id} folder={folder}
                childrenByParent={childrenByParent} counts={folderBookmarkCounts} expandedIds={expandedFolderIds}
                selectedId={activeFolderId} draggedItem={draggedItem} dropTargetId={dropTargetId}
                onToggle={toggleFolder} onSelect={selectFolder} onContextMenu={openFolderContextMenu}
                onPointerDown={beginPointerDrag}
                onPointerMove={movePointerDrag} onPointerUp={endPointerDrag} onPointerCancel={finishDrag} />)}
            </div>
          </aside>
          <section className="bookmark-folder-browser" aria-labelledby="bookmark-folder-browser-title"
            onContextMenu={(event) => {
              if ((event.target as HTMLElement).closest("a,button,input,textarea,select")) return;
              openFolderContextMenu(event, activeFolder ?? null);
            }}>
            <header>
              <div className="bookmark-folder-location">
                <nav className="bookmark-folder-breadcrumb" aria-label="当前文件夹路径">
                  <ol>
                    <li>
                      {activeFolderId ? (
                        <button type="button" onClick={() => selectFolder("")} aria-label="打开全部书签">全部书签</button>
                      ) : (
                        <span id="bookmark-folder-browser-title" aria-current="page">全部书签</span>
                      )}
                    </li>
                    {activeFolderTrail.map((folder, index) => {
                      const isCurrent = index === activeFolderTrail.length - 1;
                      return (
                        <li key={folder.id}>
                          <ChevronRight className="bookmark-folder-breadcrumb-separator" aria-hidden="true" size={13} />
                          {isCurrent ? (
                            <span id="bookmark-folder-browser-title" aria-current="page">{folder.name}</span>
                          ) : (
                            <button type="button" onClick={() => selectFolder(folder.id)} aria-label={`打开文件夹 ${folder.name}`}>{folder.name}</button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </nav>
              </div>
              <div className="bookmark-folder-browser-meta">
                <span>{folderViewFolders.length} 个文件夹 · {folderViewBookmarks.length} 条链接</span>
                {activeFolder && (
                  <button type="button" className="folder-delete-button" onClick={() => requestFolderDeletion(activeFolder.id)}
                    aria-label={`删除文件夹 ${folderPaths.get(activeFolder.id) ?? activeFolder.name}`}>
                    <Trash2 aria-hidden="true" size={14} />删除文件夹
                  </button>
                )}
              </div>
            </header>
            <div className="bookmark-folder-browser-list">
              {folderViewFolders.map((folder) => <button type="button" key={folder.id}
                className={[
                  "bookmark-folder-browser-folder",
                  dropTargetId === folder.id ? "drop-target" : "",
                  draggedItem?.kind === "folder" && draggedItem.id === folder.id ? "dragging" : "",
                ].filter(Boolean).join(" ")}
                data-folder-drop-id={folder.id}
                onContextMenu={(event) => openFolderContextMenu(event, folder)}
                onPointerDown={(event) => beginPointerDrag(event, { kind: "folder", id: folder.id })}
                onPointerMove={movePointerDrag} onPointerUp={endPointerDrag} onPointerCancel={finishDrag}
                onClick={() => {
                  if (suppressDragClick.current) return;
                  syncFolderSelection(folder.id);
                  if (activeFolderId) setExpandedFolderIds((current) => new Set(current).add(activeFolderId));
                }} aria-label={`打开文件夹 ${folder.name}`} title="拖动到其他文件夹以调整层级">
                <Folder aria-hidden="true" size={18} /><span>{folder.name}</span><small>{folderBookmarkCounts.get(folder.id) ?? 0}</small><ChevronRight aria-hidden="true" size={15} />
              </button>)}
              {renderedFolderBookmarks.map((bookmark) => <FolderBookmarkRow key={bookmark.id} bookmark={bookmark}
                folderBadge={hasQueryFilter && bookmark.folderId && bookmark.folderId !== activeFolderId
                  ? (folderPaths.get(bookmark.folderId) ?? bookmark.folderName ?? "")
                  : undefined}
                copied={copiedId === bookmark.id} dragging={draggedItem?.kind === "bookmark" && draggedItem.id === bookmark.id}
                onOpen={openBookmark} onCopy={(item) => void copyBookmark(item)} onTogglePin={(item) => void togglePinBookmark(item)} onEdit={setEditor} onRefresh={refreshBookmark}
                onDelete={(item) => void deleteBookmark(item)} onPointerDown={beginPointerDrag}
                onPointerMove={movePointerDrag} onPointerUp={endPointerDrag} onPointerCancel={finishDrag} />)}
              {remainingFolderBookmarkCount > 0 && <button ref={loadMoreCards} type="button" className="bookmark-load-more"
                onClick={() => setVisibleCardCount((count) => count + BOOKMARK_CARD_BATCH_SIZE)}>
                继续显示 <small>还有 {remainingFolderBookmarkCount} 条</small>
              </button>}
              {folderViewFolders.length === 0 && folderViewBookmarks.length === 0 && (
                <p className="bookmark-folder-browser-empty">{hasQueryFilter ? "没有符合筛选条件的书签" : "这个文件夹还是空的"}</p>
              )}
            </div>
          </section>
        </div>
      ) : (
        <div className={compact ? "bookmark-rows" : "bookmark-list link-view"} data-has-tags={hasTags}>
          {compact && <div className="bookmark-row-head"><span>名称与来源</span><span>文件夹</span>{hasTags && <span>标签</span>}<span>操作</span></div>}
          {renderedBookmarks.map((bookmark) => (
            <BookmarkItem key={bookmark.id} bookmark={bookmark} folderPath={bookmark.folderId ? folderPaths.get(bookmark.folderId) ?? bookmark.folderName ?? "" : ""}
              copied={copiedId === bookmark.id} onOpen={openBookmark} onCopy={(item) => void copyBookmark(item)}
              onTogglePin={(item) => void togglePinBookmark(item)} onSelectFolder={syncFolderSelection}
              onEdit={setEditor} onRefresh={refreshBookmark} onDelete={(item) => void deleteBookmark(item)} />
          ))}
          {remainingBookmarkCount > 0 && <button ref={loadMoreCards} type="button" className="bookmark-load-more"
            onClick={() => setVisibleCardCount((count) => count + BOOKMARK_CARD_BATCH_SIZE)}>
            继续显示 <small>还有 {remainingBookmarkCount} 条</small>
          </button>}
        </div>
      )}

      {folderContextMenu && (
        folderContextMenu.mode === "menu" ? (
          <div ref={folderContextMenuRef} className="bookmark-context-menu"
            style={{ left: folderContextMenu.x, top: folderContextMenu.y }}
            role="menu" aria-label={`${folderContextMenu.folderName} 文件夹操作`}
            onKeyDown={handleContextMenuKeyDown}>
              <button type="button" role="menuitem" autoFocus onClick={() => {
                setNewBookmarkFolderId(folderContextMenu.folderId ?? "");
                setRefreshEditor(false);
                setEditor("new");
                closeFolderContextMenu();
              }}>
                <Plus aria-hidden="true" size={15} /><span>在此文件夹添加书签…</span>
              </button>
              <button type="button" role="menuitem"
                onClick={() => setFolderContextMenu((current) => current ? { ...current, mode: "create" } : null)}>
                <FolderPlus aria-hidden="true" size={15} />
                <span>{folderContextMenu.folderId ? "新建子文件夹…" : "新建文件夹…"}</span>
              </button>
              {folderContextMenu.folderId && (
                <>
                  <button type="button" role="menuitem" onClick={() => {
                    setFolderNameDraft(folderContextMenu.folderName);
                    setFolderContextMenu((current) => current ? { ...current, mode: "rename" } : null);
                  }}>
                    <Pencil aria-hidden="true" size={15} /><span>重命名文件夹…</span>
                  </button>
                  <span className="bookmark-context-menu-separator" role="separator" />
                  <button type="button" role="menuitem" className="danger" onClick={() => {
                    requestFolderDeletion(folderContextMenu.folderId as string);
                    closeFolderContextMenu();
                  }}>
                    <Trash2 aria-hidden="true" size={15} /><span>删除文件夹</span>
                  </button>
                </>
              )}
          </div>
        ) : (
          <dialog ref={folderNameDialog} className="bookmark-editor"
            style={{ margin: "auto", width: "min(420px, calc(100vw - 48px))", color: "var(--text)" }}
            aria-label={folderContextMenu.mode === "rename"
              ? `重命名文件夹 ${folderContextMenu.folderName}`
              : `在 ${folderContextMenu.folderName} 中新建文件夹`}
            data-unsaved={folderDirty || undefined} data-save-pending={savingFolder || undefined} aria-busy={savingFolder}
            onCancel={(event) => { event.preventDefault(); void requestCloseFolder(); }}>
            <header className="bookmark-editor-header">
              <h2>{folderContextMenu.mode === "rename" ? "重命名文件夹" : "新建文件夹"}</h2>
              <button type="button" className="icon-button" disabled={folderBusy} onClick={requestCloseFolder} aria-label="关闭">
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <form className="bookmark-form" onSubmit={(event) => void saveContextFolder(event)}>
              <label className="field-label" htmlFor="bookmark-context-folder-name" style={{ overflowWrap: "anywhere" }}>
                {folderContextMenu.mode === "rename" ? "文件夹名称"
                  : folderContextMenu.folderId ? `在“${folderContextMenu.folderName}”中新建` : "根文件夹名称"}
                <input id="bookmark-context-folder-name" disabled={folderBusy} value={folderNameDraft}
                  onChange={(event) => { setFolderNameDraft(event.target.value); setContextMenuError(""); }}
                  placeholder="文件夹名称" aria-invalid={Boolean(contextMenuError)} />
              </label>
              {contextMenuError && <p role="alert" className="form-error">{contextMenuError}</p>}
              <footer className="bookmark-editor-actions">
                <button type="button" className="button-secondary" disabled={folderBusy} onClick={requestCloseFolder}>取消</button>
                <button type="submit" className="button-primary" disabled={folderBusy || !folderNameDraft.trim()}>
                  {savingFolder ? "正在保存…" : folderContextMenu.mode === "rename" ? "保存名称" : "创建文件夹"}
                </button>
              </footer>
            </form>
          </dialog>
        )
      )}

      {editor && (
        <BookmarkEditor key={editor === "new" ? "new" : editor.id}
          bookmark={editor === "new" ? null : editor}
          initialFolderId={editor === "new" ? newBookmarkFolderId ?? activeFolderId : undefined}
          refreshOnOpen={refreshEditor}
          folders={folders}
          availableTags={tags}
          onClose={closeBookmarkEditor}
          onSave={saveBookmark} />
      )}

      {folderDeleteRequest && (
        <div className="dialog-backdrop">
          <section {...deleteDialog} role="dialog" aria-modal="true" aria-labelledby="folder-delete-title" className="bookmark-editor folder-delete-dialog">
            <header className="bookmark-editor-header">
              <div><h2 id="folder-delete-title">删除文件夹？</h2></div>
              <button type="button" className="icon-button" disabled={deletingFolder}
                onClick={() => setFolderDeleteRequest(null)} aria-label="关闭删除确认">
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <div className="folder-delete-content">
              <p>即将删除“{folderDeleteRequest.path}”。此操作无法撤销。</p>
              {(folderDeleteRequest.childCount > 0 || folderDeleteRequest.bookmarkCount > 0) && (
                <>
                  <div className="folder-delete-summary" role="note">
                    {folderDeleteRequest.childCount > 0 && <span><strong>{folderDeleteRequest.childCount}</strong> 个子文件夹</span>}
                    {folderDeleteRequest.bookmarkCount > 0 && <span><strong>{folderDeleteRequest.bookmarkCount}</strong> 条书签</span>}
                  </div>
                  <label className="folder-delete-confirmation">
                    <input type="checkbox" checked={folderDeleteConfirmed} disabled={deletingFolder}
                      onChange={(event) => setFolderDeleteConfirmed(event.target.checked)} />
                    <span>我确认删除这个文件夹及其中全部内容</span>
                  </label>
                </>
              )}
              {modalError && <p role="alert" tabIndex={-1} className="form-error">{modalError}</p>}
              <footer className="bookmark-editor-actions">
                <button type="button" className="button-secondary" disabled={deletingFolder}
                  onClick={() => setFolderDeleteRequest(null)}>取消</button>
                <button type="button" className="button-danger" disabled={deletingFolder || (
                  (folderDeleteRequest.childCount > 0 || folderDeleteRequest.bookmarkCount > 0) && !folderDeleteConfirmed
                )} onClick={() => void deleteFolder()}>
                  {deletingFolder ? "正在删除…" : folderDeleteRequest.childCount > 0 || folderDeleteRequest.bookmarkCount > 0
                    ? "删除全部内容" : "删除文件夹"}
                </button>
              </footer>
            </div>
          </section>
        </div>
      )}

      {importPreview && (
        <div className="dialog-backdrop">
          <section {...importDialog} role="dialog" aria-modal="true" aria-labelledby="bookmark-import-title" className="bookmark-editor import-dialog">
            <header className="bookmark-editor-header">
              <div><h2 id="bookmark-import-title">导入检查</h2></div>
              <button type="button" className="icon-button" onClick={closeImportPreview} disabled={importing} aria-label="关闭"><X aria-hidden="true" size={18} /></button>
            </header>
            <div className="import-preview">
              <div className="import-overview" aria-label="导入内容统计">
                <span><strong>{importPreview.bookmarks.length}</strong> 条有效书签</span>
                <span>涉及 <strong>{importPreview.folderPaths.length}</strong> 个文件夹（含上级）</span>
                <span>不导入空文件夹</span>
              </div>
              <div className="import-checks" aria-label="自动处理结果">
                <div className="import-check-row">
                  <Check aria-hidden="true" size={16} />
                  <div><strong>重复网址</strong><span>{importPreview.duplicateInFileCount > 0 ? `${importPreview.duplicateInFileCount} 条文件内重复将自动去重` : "未发现文件内重复"}</span></div>
                </div>
                <div className="import-check-row">
                  <Check aria-hidden="true" size={16} />
                  <div><strong>无效地址</strong><span>{importPreview.invalidCount > 0 ? `${importPreview.invalidCount} 条无效地址将自动跳过` : "未发现无效地址"}</span></div>
                </div>
                <div className="import-check-row">
                  <Check aria-hidden="true" size={16} />
                  <div><strong>资料库检查</strong><span>{existingImportCount > 0 ? `${existingImportCount} 条网址已存在于资料库` : "未发现资料库中的重复网址"}</span></div>
                </div>
              </div>
              {existingImportCount > 0 && (
                <fieldset>
                  <legend>如何处理资料库中已有的网址？</legend>
                  <label className="import-strategy-option">
                    <input type="radio" name="import-strategy" disabled={importing} checked={importStrategy === "skip"} onChange={() => selectImportStrategy("skip")} />
                    <span><strong>保留现有书签</strong><small>跳过这些网址，不修改资料库中的内容</small></span>
                  </label>
                  <label className="import-strategy-option">
                    <input type="radio" name="import-strategy" disabled={importing} checked={importStrategy === "fill"} onChange={() => selectImportStrategy("fill")} />
                    <span><strong>补全缺失信息</strong><small>只补空白标题和文件夹，不覆盖已有内容</small></span>
                  </label>
                </fieldset>
              )}
              {importPreview.bookmarks.length === 0
                ? <p className="import-security-note">请选择含有网页书签的 HTML 文件。</p>
                : importTargetCount === 0
                  ? <p className="import-security-note">当前文件中的书签均已在资料库中，选择跳过不会修改现有内容。可切换为「补全缺失信息」或重新选择文件。</p>
                  : <ImportOptions value={enrichAfterImport} onChange={setEnrichAfterImport}
                      count={importTargetCount} disabled={importing} />}
              {modalError && <p role="alert" tabIndex={-1} className="form-error">{modalError}</p>}
              <footer className="bookmark-editor-actions">
                <button type="button" className="button-secondary" onClick={closeImportPreview} disabled={importing}>取消</button>
                {importTargetCount === 0 && (
                  <button type="button" className="button-secondary" onClick={reselectImportFile} disabled={importing || readingImport || enrichingImport}>重新选择文件</button>
                )}
                <button type="button" className="button-primary" onClick={() => void importBookmarks()} disabled={importActionDisabled}>{importActionLabel}</button>
              </footer>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
