import { shortcut } from "../shared/shortcut";
import { Guide, HoverTips } from "../features/guide/Guide";
import { allowDraftNavigation, hasDraft, keepsSettingsDraft, useDraftGuard } from "./useDraftGuard";
import { tip } from "../features/guide/tips";
import { UpdateNotice } from "../features/settings/Updates";
import { ResetAlerts, UnreadDot, useUnreadCount } from "../features/resetAlerts/ResetAlerts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PanelLeft, Pin, Search, SquarePen, X } from "lucide-react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useBrowserPreference } from "./browser/BrowserPreferenceProvider";
import { PRIMARY_NAV_ITEMS, SETTINGS_NAV_ITEM, type NavigationItem } from "./navigation";
import { AppRoutes } from "./routes";
import type { HomeStore } from "../features/home/HomeRepository";
import appIcon from "../../src-tauri/icons/128x128.png";
import { bookmarkHostname } from "../features/bookmarks/url";
import { LocalBookmarkIcon } from "../features/bookmarks/BookmarkIcon";
import { GlobalSearch } from "../features/search/GlobalSearch";
import { openExternalUrl } from "../shared/openExternal";

function safeInitial(url: string, title: string): string {
  try {
    return bookmarkHostname(url).slice(0, 1).toUpperCase();
  } catch {
    return (title || "•").slice(0, 1).toUpperCase();
  }
}

function NavigationLink({ item }: { item: NavigationItem }) {
  const Icon = item.icon;
  const unread = useUnreadCount();
  const count = item.path === "/tools" || item.path === "/" ? unread : 0;
  const hint = tip(item.path);
  return (
    <NavLink
      to={item.path}
      aria-label={item.label}
      {...hint}
      aria-description={(count ? count + " 条未读额度提醒。" : "") + hint["aria-description"]}
      end={item.path === "/"}
      className={({ isActive }) => `nav-link${isActive ? " nav-link-active" : ""}`}
    >
      <span className="nav-icon" aria-hidden="true"><Icon size={18} /><UnreadDot count={count} /></span>
      <span>{item.label}</span>
    </NavLink>
  );
}

const NARROW = "(max-width: 1100px)";

export function AppShell(props: { homeRepository: HomeStore }) {
  return <ResetAlerts><ShellContent {...props} /></ResetAlerts>;
}

function ShellContent({ homeRepository }: { homeRepository: HomeStore }) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  const [collapsed, setCollapsed] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const sidebarCollapsed = narrow ? !overlay : collapsed;
  const [notice, setNotice] = useState("");
  useDraftGuard(setNotice);
  const [skillImport, setSkillImport] = useState<{ message: string; path?: string } | null>(null);
  const navigate = useNavigate();
  const [pinnedBookmarks, setPinnedBookmarks] = useState<Awaited<ReturnType<HomeStore["pinned"]>>>([]);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const location = useLocation();
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const update = () => { setNarrow(mq.matches); setOverlay(false); };
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onImport = (event: Event) => setSkillImport((event as CustomEvent).detail);
    window.addEventListener("fangcun:skill-import", onImport);
    return () => window.removeEventListener("fangcun:skill-import", onImport);
  }, []);

  const viewImport = () => {
    if (!skillImport?.path) return;
    if (hasDraft() || document.querySelector('[role="dialog"], dialog[open]')) {
      setNotice("请先保存或关闭正在编辑的内容");
      return;
    }
    navigate(skillImport.path);
    setSkillImport(null);
  };

  const showSearch = useCallback(() => {
    if (document.querySelector('dialog[open]')) return;
    if (document.getElementById("ai-draft")) {
      setNotice("「智能服务」有未保存的配置，请先返回该页处理");
      return;
    }
    if (hasDraft() || document.querySelector('.bookmark-editor:not(.prompt-editor-dialog)')) {
      setNotice("请先保存或关闭正在编辑的内容");
      return;
    }
    setOverlay(false);
    setNotice("");
    setSearchOpen(true);
  }, []);
  const { preference: browserPreference } = useBrowserPreference();
  const canQuickAdd = ["/", "/bookmarks", "/prompts", "/skills"].includes(location.pathname);
  const quickAdd = useCallback(() => {
    if (document.querySelector('[role="dialog"], dialog[open]')) return;
    setOverlay(false);
    window.dispatchEvent(new CustomEvent("fangcun:quick-add"));
  }, []);

  const loadPinned = useCallback(async () => {
    try {
      setPinnedBookmarks(await homeRepository.pinned());
    } catch {
      setNotice("常用书签暂时无法读取");
    }
  }, [homeRepository]);

  useEffect(() => {
    void loadPinned();
    const refreshPinned = () => { void loadPinned(); };
    window.addEventListener("fangcun:bookmarks-changed", refreshPinned);
    return () => window.removeEventListener("fangcun:bookmarks-changed", refreshPinned);
  }, [loadPinned]);

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (event.key === "Escape") setOverlay(false);
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "k") {
        event.preventDefault();
        showSearch();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "n" && canQuickAdd) {
        event.preventDefault();
        quickAdd();
      }
    };
    window.addEventListener("keydown", openSearch);
    window.addEventListener("fangcun:open-search", showSearch);
    return () => {
      window.removeEventListener("keydown", openSearch);
      window.removeEventListener("fangcun:open-search", showSearch);
    };
  }, [canQuickAdd, quickAdd, showSearch]);

  useLayoutEffect(() => {
    setOverlay(false);
    const element = content.current;
    if (!element) return;
    const key = `fangcun:scroll:${location.pathname}`;
    try {
      const saved = Number(window.sessionStorage.getItem(key) ?? 0);
      element.scrollTop = Number.isFinite(saved) ? saved : 0;
    } catch { element.scrollTop = 0; }
    return () => {
      try { window.sessionStorage.setItem(key, String(element.scrollTop)); } catch { /* non-critical UI state */ }
    };
  }, [location.pathname]);

  return (
    <div className={sidebarCollapsed ? "app-shell sidebar-collapsed" : "app-shell"}
      onClickCapture={async (event) => {
        const link = (event.target as HTMLElement).closest("a");
        const destination = link?.getAttribute("href");
        if (!destination?.startsWith("/") || destination.startsWith("//") || event.defaultPrevented
          || link?.target || link?.hasAttribute("download")) return;
        if (hasDraft() && !keepsSettingsDraft(location.pathname, destination)) {
          event.preventDefault();
          if (destination === location.pathname + location.search + location.hash) return;
          if (!await allowDraftNavigation()) return;
          navigate(destination);
        }
        setOverlay(false);
      }}>
      {narrow && overlay && <button className="nav-shade" tabIndex={-1} aria-label="关闭侧栏" onClick={() => setOverlay(false)} />}
      <aside className="app-sidebar">
        <div className="app-sidebar-heading">
          <div className="app-brand" aria-label="方寸">
            <img className="app-brand-mark" src={appIcon} alt="" />
            <span className="app-brand-word">方寸</span>
          </div>
          <button
            type="button"
            className="sidebar-toggle"
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            onClick={() => narrow ? setOverlay(!overlay) : setCollapsed(!collapsed)}
            aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
          >
            <PanelLeft aria-hidden="true" size={18} />
          </button>
        </div>
        <nav aria-label="主导航" className="app-navigation">
          <div className="app-navigation-utilities">
            <button type="button" className="nav-link nav-search-button" aria-label="搜索" {...tip("search")} onClick={showSearch}>
              <span className="nav-icon" aria-hidden="true"><Search size={18} /></span><span>搜索</span><kbd>{shortcut("K")}</kbd>
            </button>
            <button type="button" className="nav-link nav-search-button" aria-label="快速添加"
              {...(canQuickAdd ? tip("add") : { title: "当前页面不支持快速添加" })} disabled={!canQuickAdd} onClick={quickAdd}>
              <span className="nav-icon" aria-hidden="true"><SquarePen size={18} /></span><span>快速添加</span><kbd>{shortcut("N")}</kbd>
            </button>
          </div>
          {PRIMARY_NAV_ITEMS.map((item) => <NavigationLink key={item.path} item={item} />)}
          {pinnedBookmarks.length > 0 && (
            <div className="sidebar-pinned-section" aria-label="常用书签">
              <div className="sidebar-pinned-title">
                <Pin aria-hidden="true" size={12} />
                <span>常用书签</span>
              </div>
              <div className="sidebar-pinned-list">
                {pinnedBookmarks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="sidebar-pinned-link"
                    title={item.title}
                    aria-label={`打开常用书签 ${item.title}`}
                    onClick={() => void openExternalUrl(item.url, browserPreference).catch(() => setNotice("无法打开此书签"))}
                  >
                    <LocalBookmarkIcon url={item.url} src={item.faviconUrl}
                      fallback={<span className="sidebar-pinned-fallback">{safeInitial(item.url, item.title)}</span>} />
                    <span className="sidebar-pinned-label">{item.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="app-navigation-spacer" />
          <NavigationLink item={SETTINGS_NAV_ITEM} />
        </nav>
      </aside>
      <Guide>
        <main ref={content} className="app-content"><AppRoutes homeRepository={homeRepository} /></main>
      </Guide>
      <HoverTips key={location.key} />
      <UpdateNotice />
      {notice && <div role="status" className="app-notice">{notice}</div>}
      {!notice && skillImport && (
        <div className="app-notice library-saved-notice" role="status">
          {skillImport.message}
          {skillImport.path && <button type="button" onClick={viewImport}>查看</button>}
          <button type="button" aria-label="关闭导入提示" onClick={() => setSkillImport(null)}><X size={15} aria-hidden="true" /></button>
        </div>
      )}
      <GlobalSearch open={searchOpen} onClose={closeSearch} />
    </div>
  );
}
