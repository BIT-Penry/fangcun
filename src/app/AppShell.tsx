import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pin, Search, SquarePlus } from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import { useBrowserPreference } from "./browser/BrowserPreferenceProvider";
import { PRIMARY_NAV_ITEMS, SETTINGS_NAV_ITEM, type NavigationItem } from "./navigation";
import { AppRoutes } from "./routes";
import { useBookmarksStore } from "../features/bookmarks/BookmarksContext";
import type { Bookmark } from "../features/bookmarks/types";
import { bookmarkHostname } from "../features/bookmarks/url";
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
  return (
    <NavLink
      to={item.path}
      end={item.path === "/"}
      className={({ isActive }) => `nav-link${isActive ? " nav-link-active" : ""}`}
    >
      <span className="nav-icon" aria-hidden="true"><Icon size={18} /></span>
      <span>{item.label}</span>
    </NavLink>
  );
}

export function AppShell() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [pinnedBookmarks, setPinnedBookmarks] = useState<Bookmark[]>([]);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const location = useLocation();
  const content = useRef<HTMLElement>(null);
  const bookmarksRepository = useBookmarksStore();
  const { preference: browserPreference } = useBrowserPreference();
  const canQuickAdd = ["/", "/bookmarks", "/prompts", "/skills"].includes(location.pathname);
  const quickAdd = useCallback(() => {
    window.dispatchEvent(new CustomEvent("fangcun:quick-add"));
  }, []);

  const loadPinned = useCallback(async () => {
    try {
      const all = await bookmarksRepository.listBookmarks();
      const pinned = all
        .filter((item) => Boolean(item.pinnedAt))
        .sort((left, right) => (left.pinnedAt ?? "").localeCompare(right.pinnedAt ?? ""));
      setPinnedBookmarks(pinned);
    } catch {
      /* non-critical sidebar shortcut */
    }
  }, [bookmarksRepository]);

  useEffect(() => {
    void loadPinned();
    const refreshPinned = () => { void loadPinned(); };
    window.addEventListener("fangcun:bookmarks-changed", refreshPinned);
    return () => window.removeEventListener("fangcun:bookmarks-changed", refreshPinned);
  }, [loadPinned]);

  useEffect(() => {
    const showSearch = () => setSearchOpen(true);
    const openSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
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
  }, [canQuickAdd, quickAdd]);

  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const key = `fangcun:scroll:${location.pathname}`;
    const saved = Number(window.sessionStorage.getItem(key) ?? 0);
    element.scrollTop = Number.isFinite(saved) ? saved : 0;
    return () => {
      try { window.sessionStorage.setItem(key, String(element.scrollTop)); } catch { /* non-critical UI state */ }
    };
  }, [location.pathname]);

  return (
    <div className={sidebarCollapsed ? "app-shell sidebar-collapsed" : "app-shell"}>
      <aside className="app-sidebar">
        <div className="app-sidebar-heading">
          <div className="app-brand" aria-label="方寸">
            <span className="app-brand-mark" aria-hidden="true">方</span>
            <span className="app-brand-word">方寸</span>
          </div>
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed((current) => !current)}
            aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
          >
            {sidebarCollapsed
              ? <ChevronRight aria-hidden="true" size={18} />
              : <ChevronLeft aria-hidden="true" size={18} />}
          </button>
        </div>
        <nav aria-label="主导航" className="app-navigation">
          {PRIMARY_NAV_ITEMS.map((item) => <NavigationLink key={item.path} item={item} />)}
          <div className="app-navigation-utilities">
            <button type="button" className="nav-link nav-search-button" onClick={() => setSearchOpen(true)}>
              <span className="nav-icon" aria-hidden="true"><Search size={18} /></span><span>搜索</span><kbd>⌘K</kbd>
            </button>
            {canQuickAdd && <button type="button" className="nav-link nav-search-button" onClick={quickAdd}>
              <span className="nav-icon" aria-hidden="true"><SquarePlus size={18} /></span><span>快速添加</span><kbd>⌘N</kbd>
            </button>}
          </div>
          {pinnedBookmarks.length > 0 && (
            <div className="sidebar-pinned-section" aria-label="常用书签">
              <div className="sidebar-pinned-title">
                <Pin aria-hidden="true" size={12} />
                <span>常用书签</span>
              </div>
              <div className="sidebar-pinned-list">
                {pinnedBookmarks.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="sidebar-pinned-link"
                    title={item.title}
                    aria-label={`打开常用书签 ${item.title}`}
                    onClick={() => void openExternalUrl(item.url, browserPreference)}
                  >
                    {item.faviconUrl ? (
                      <img
                        src={item.faviconUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={(event) => { event.currentTarget.style.display = "none"; }}
                      />
                    ) : (
                      <span className="sidebar-pinned-fallback">{safeInitial(item.url, item.title)}</span>
                    )}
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
      <main ref={content} className="app-content"><AppRoutes /></main>
      <GlobalSearch open={searchOpen} onClose={closeSearch} />
    </div>
  );
}
