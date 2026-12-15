import { isWindows } from "../../shared/platform";
import { shortcut } from "../../shared/shortcut";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Compass, Globe, Search, Sparkles, Upload } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { featureTours, type Feature, type TourStep } from "./featureTours";
import "./guide.css";

const bookmarkSteps = [
  { target: '.app-sidebar [data-guide="/bookmarks"]', icon: Bookmark, title: "把书签放在一起",
    body: `把 ${isWindows() ? "Edge" : "Safari"}、Chrome 等浏览器的书签导入方寸，以后只需在一个地方查找。`, next: "进入书签" },
  { target: '[data-guide="import"]', icon: Upload, title: "导入浏览器书签",
    body: "从浏览器导出 HTML 文件，再点这里。导入前可以预览文件夹和重复链接。", next: "下一步" },
  { target: '[data-tour="bookmark-search"]', icon: Search, title: "记得几个字就能找",
    body: `输入网站名、网址或标签试试。以后在任何页面按 ${shortcut("K")}，也能直接搜书签。`, next: "下一步" },
  { target: '[data-guide="finder"]', icon: Sparkles, title: "忘了名字，就说用途",
    body: "试试「从图片提取配色的网站」。先在本机查找，你确认后才会发给 AI。", next: "去设置" },
  { target: '[data-tour="browser"]', icon: Globe, title: "用喜欢的浏览器打开",
    body: "在这里选一个浏览器，以后从方寸打开的书签都会用它。也可以保留「跟随系统」。", next: "完成" },
];

// Keep the existing keys so upgrades retain both startup and per-feature choices.
const enabledKey = "fangcun.guide.features";
type GuideName = "bookmarks" | Feature;
const modeKey = (name: GuideName) => name === "bookmarks" ? "fangcun.guide.startup" : "fangcun.guide.tour." + name;

function readEnabled() {
  try { return localStorage.getItem(enabledKey) !== "off"; } catch { return false; }
}

function readMode(name: GuideName) {
  try { return localStorage.getItem(modeKey(name)); } catch { return "once"; }
}

function shouldShow(name: GuideName) {
  const mode = readMode(name);
  // Older feature tours stored "1" after their first visit.
  return mode === null || mode === "always";
}

const GuideContext = createContext<{
  enabled: boolean; failed: boolean; toggle: () => void; replay: () => void;
} | null>(null);

export function Guide({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [enabled, setEnabled] = useState(readEnabled);
  const [open, setOpen] = useState(() => enabled && location.pathname === "/" && !location.search && !location.hash && shouldShow("bookmarks"));
  const [failed, setFailed] = useState(false);

  function toggle() {
    try {
      localStorage.setItem(enabledKey, enabled ? "off" : "on");
      setEnabled(!enabled);
      setFailed(false);
    } catch { setFailed(true); }
  }

  function replay() {
    try {
      for (const name of Object.keys(featureTours) as Feature[]) {
        if (readMode(name) !== "always") localStorage.removeItem(modeKey(name));
      }
      setFailed(false);
      setOpen(true);
    } catch { setFailed(true); }
  }

  return <GuideContext.Provider value={{ enabled, failed, toggle, replay }}>
    {children}
    {open && createPortal(<Tour name="bookmarks" close={() => setOpen(false)} />, document.body)}
  </GuideContext.Provider>;
}

export function GuideSettings({ disabled }: { disabled?: boolean }) {
  const guide = useContext(GuideContext);
  if (!guide) return null;
  return <>
    <div className="preference-row">
      <div>
        <h2>新手引导</h2>
        {guide.failed && <p className="error" role="alert">无法保存引导偏好</p>}
      </div>
      <div className="preferences-actions">
        <button className="button-secondary" disabled={disabled || !guide.enabled}
          title={disabled ? "请先完成当前操作或保存智能服务配置" : !guide.enabled ? "请先打开新手引导" : "重看书签引导，其他功能下次进入时显示"}
          onClick={guide.replay}><Compass size={16} />重看引导</button>
        <button className="selection-switch" type="button" role="switch" aria-label="新手引导"
          aria-checked={guide.enabled} onClick={guide.toggle} />
      </div>
    </div>
    <HoverTipSetting />
  </>;
}

export function FeatureGuide({ name, skip = false }: { name: Feature; skip?: boolean }) {
  const guide = useContext(GuideContext);
  // Remember how the page was entered, even after a quick action clears its query string.
  const [open, setOpen] = useState(() => guide?.enabled && !skip && shouldShow(name));
  return open ? createPortal(<Tour name={name} close={() => setOpen(false)} />, document.body) : null;
}

function Tour({ name, close }: { name: GuideName; close: () => void }) {
  const steps: TourStep[] = name === "bookmarks" ? bookmarkSteps : featureTours[name];
  const [always, setAlways] = useState(() => readMode(name) === "always");
  const [failed, setFailed] = useState(false);

  function save(repeat: boolean) {
    try {
      localStorage.setItem(modeKey(name), repeat ? "always" : "once");
      setAlways(repeat);
      setFailed(false);
    } catch { setFailed(true); }
  }

  useEffect(() => {
    if (readMode(name) === null) save(false);
  }, [name]);

  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const start = useRef(location.pathname + location.search + location.hash);
  const navigate = useNavigate();
  const { target, icon: Icon, title, body, next } = steps[index];
  const entry = name === "bookmarks" && index === 0;

  function move(to: number) {
    if (to === steps.length) return close();
    if (name !== "bookmarks") return setIndex(to);
    const route = to === 0 ? start.current : to === steps.length - 1 ? "/settings#general" : "/bookmarks";
    if (route !== location.pathname + location.search + location.hash) {
      if (document.querySelector('[data-unsaved="true"], [role="dialog"], dialog[open]:not(.guide-tour)')) return close();
      navigate(route, { replace: true });
    }
    setIndex(to);
  }

  function tryStep(event: React.MouseEvent) {
    if (entry) return move(1);
    // Only a direct click on the highlight hands control to the real field or button.
    const el = document.querySelector<HTMLElement>(target);
    dialog.current?.close();
    close();
    if (!el) return;
    if (el instanceof HTMLButtonElement && el.form && el.type === "submit") {
      // Don't submit an unfinished subscription from the guide.
      el.form.querySelector<HTMLElement>("input, textarea")?.focus();
    } else if (el instanceof HTMLButtonElement) el.click();
    else if (el.matches('fieldset, [role="group"], nav')) {
      // A highlighted group can contain several choices. Only activate the one clicked.
      const choices = Array.from(el.querySelectorAll<HTMLElement>("button, label"));
      const choice = choices.find(item => {
        const rect = item.getBoundingClientRect();
        return event.clientX >= rect.left && event.clientX < rect.right && event.clientY >= rect.top && event.clientY < rect.bottom;
      });
      if (choice) choice.click();
      else el.querySelector<HTMLElement>(":checked, [aria-pressed=true], button")?.focus();
    } else {
      (el.querySelector("input") ?? el).focus();
      if (el instanceof HTMLSelectElement && !el.disabled) el.showPicker?.();
    }
  }

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    panel.current?.focus();
    return () => node.close();
  }, []);

  // A loaded prompt or paper can replace the empty-state target on the same step.
  useLayoutEffect(() => {
    const node = dialog.current!;
    const card = panel.current!;
    const el = document.querySelector<HTMLElement>(target);
    if (!el) {
      delete node.dataset.side;
      return;
    }
    const place = () => {
      const rect = el.getBoundingClientRect();
      const side = entry;
      const above = !side && rect.bottom + card.offsetHeight + 28 > innerHeight && rect.top > innerHeight - rect.bottom;
      const clamp = (v: number, max: number) => Math.max(12, Math.min(v, max - 12));
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const left = side ? rect.right + 20 : clamp(cx - card.offsetWidth / 2, innerWidth - card.offsetWidth);
      const top = side ? clamp(cy - 46, innerHeight - card.offsetHeight)
        : clamp(above ? rect.top - card.offsetHeight - 16 : rect.bottom + 16, innerHeight - card.offsetHeight);
      node.dataset.side = side ? "right" : above ? "above" : "below";
      for (const [prop, value] of Object.entries({
        x: rect.left, y: rect.top, w: rect.width, h: rect.height, top, left, pointer: side ? cy - top : cx - left,
      })) node.style.setProperty("--guide-" + prop, value + "px");
    };
    // AppShell restores saved scroll positions after child layout effects.
    const frame = requestAnimationFrame(() => {
      el.scrollIntoView?.({ block: "nearest", behavior: "instant" });
      const rect = el.getBoundingClientRect();
      if (!entry && Math.max(rect.top, innerHeight - rect.bottom) < card.offsetHeight + 28) {
        el.scrollIntoView?.({ block: "start", behavior: "instant" });
      }
      place();
    });
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(card);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  });

  return <dialog ref={dialog} className="guide-tour" aria-label="方寸新手引导"
    onCancel={(e) => { e.preventDefault(); close(); }}
    onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
    <button type="button" className="guide-target" aria-label={entry ? "打开书签页" : "试一试"} onClick={tryStep} />
    <div className="guide-panel" ref={panel} tabIndex={-1}>
      <header><span>方寸指南　{index + 1} / {steps.length}</span>
        {index < steps.length - 1 && <button onClick={close}>跳过</button>}
      </header>
      <div aria-live="polite" aria-atomic="true">
        <h2><Icon size={19} aria-hidden="true" />{title}</h2>
        <p>{body}</p>
      </div>
      <footer>
        <label>
          <button className="selection-switch" type="button" role="switch" aria-label="下次仍显示"
            aria-checked={always} onClick={() => save(!always)} />
          下次仍显示
        </label>
        {index > 0 && <button onClick={() => move(index - 1)}>上一步</button>}
        <button className="button-primary" onClick={() => move(index + 1)}>{next ?? (index === steps.length - 1 ? "完成" : "下一步")}</button>
      </footer>
      {failed && <p role="alert">无法保存引导偏好</p>}
    </div>
  </dialog>;
}

const hoverKey = "fangcun.guide.hover";
function readHoverTips() {
  try { return localStorage.getItem(hoverKey) !== "off"; } catch { return true; }
}

function subscribeHoverTips(update: () => void) {
  window.addEventListener(hoverKey, update);
  return () => window.removeEventListener(hoverKey, update);
}

function HoverTipSetting() {
  const enabled = useSyncExternalStore(subscribeHoverTips, readHoverTips);
  const [failed, setFailed] = useState(false);
  function toggle() {
    try {
      localStorage.setItem(hoverKey, enabled ? "off" : "on");
      window.dispatchEvent(new Event(hoverKey));
      setFailed(false);
    } catch { setFailed(true); }
  }

  return <div className="preference-row">
    <div>
      <h2>悬停提示</h2>
      {failed && <p className="error" role="alert">无法保存悬停提示偏好</p>}
    </div>
    <button className="selection-switch" type="button" role="switch" aria-label="悬停提示"
      aria-checked={enabled} onClick={toggle} />
  </div>;
}

export function HoverTips() {
  const enabled = useSyncExternalStore(subscribeHoverTips, readHoverTips);
  return enabled ? <HoverBubble /> : null;
}

function HoverBubble() {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const hide = () => { clearTimeout(timer); setTarget(null); };
    const show = (event: MouseEvent | FocusEvent) => {
      const el = event.target instanceof Element && event.target.closest<HTMLElement>("[data-guide]");
      if (!el || el.matches(":disabled") || (event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) return;
      const keyboard = event.type === "focusin";
      if (keyboard && !el.matches(":focus-visible")) return;
      hide();
      timer = setTimeout(() => {
        if (el.isConnected && !document.querySelector("dialog[open], [role=dialog]")) setTarget(el);
      }, keyboard ? 0 : 500);
    };
    const leave = (event: MouseEvent | FocusEvent) => {
      const el = event.target instanceof Element && event.target.closest("[data-guide]");
      if (el && !(event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) hide();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("mouseover", show, { signal });
    document.addEventListener("mouseout", leave, { signal });
    document.addEventListener("focusin", show, { signal });
    document.addEventListener("focusout", leave, { signal });
    document.addEventListener("pointerdown", hide, { capture: true, signal });
    document.addEventListener("keydown", escape, { signal });
    document.addEventListener("click", hide, { signal });
    window.addEventListener("scroll", hide, { capture: true, signal });
    window.addEventListener("resize", hide, { signal });
    window.addEventListener("blur", hide, { signal });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  useLayoutEffect(() => {
    if (!target || !bubble.current) return;
    const rect = target.getBoundingClientRect();
    const tip = bubble.current;
    const side = !!target.closest(".app-sidebar");
    const x = side ? rect.right + 14 : rect.left + (rect.width - tip.offsetWidth) / 2;
    const y = side ? rect.top + (rect.height - tip.offsetHeight) / 2 :
      rect.bottom + tip.offsetHeight + 10 < innerHeight ? rect.bottom + 8 : rect.top - tip.offsetHeight - 8;
    tip.style.left = Math.max(8, Math.min(x, innerWidth - tip.offsetWidth - 8)) + "px";
    tip.style.top = Math.max(8, Math.min(y, innerHeight - tip.offsetHeight - 8)) + "px";
  }, [target]);

  if (!target) return null;
  return <div className="guide-hint" role="tooltip" ref={bubble}>
    {target.closest(".sidebar-collapsed .app-sidebar") && <strong>{target.getAttribute("aria-label")}</strong>}
    {target.getAttribute("aria-description")}
  </div>;
}
