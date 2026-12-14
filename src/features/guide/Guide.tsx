import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Bookmark, Compass, Search, SlidersHorizontal, Wrench } from "lucide-react";
import "./guide.css";

const steps = [
  ["/bookmarks", Bookmark, "把书签放在一起", "用「导入 HTML」汇总各浏览器的书签。忘了网站名，点「智能寻签」描述用途就能找。"],
  ["search", Search, "随时找，随手存", "按 ⌘K 搜书签、提示词和工具。在首页按 ⌘N，可以直接添加资料。"],
  ["/", BookOpen, "追踪你的研究方向", "在首页下方展开「论文追踪」，点「新建订阅」，输入关键词就能追踪 arXiv 新论文。"],
  ["/tools", Wrench, "读论文时打开工具箱", "在「翻译」里开启划词浮条，在「颜色工具」里试试图表配色。"],
  ["/settings", SlidersHorizontal, "按你的习惯使用方寸", "在「通用」里指定打开书签的浏览器，也能重看引导。需要 AI 时，再到「智能服务」配置模型。"],
] as const;

const key = "fangcun.guide.startup";
function readMode() {
  try { return localStorage.getItem(key); } catch { return "once"; }
}

export function Guide({ manual = false }: { manual?: boolean }) {
  const [mode, setMode] = useState(readMode);
  const [open, setOpen] = useState(!manual && mode !== "once");
  const [failed, setFailed] = useState(false);
  function save(value: string) {
    try {
      localStorage.setItem(key, value);
      setMode(value);
      setFailed(false);
    } catch { setFailed(true); }
  }

  useEffect(() => {
    if (open && mode === null) save("once");
  }, [open, mode]);

  return <>
    {manual && <div className="preference-row">
      <div>
        <h2>新手引导</h2>
        {failed && !open && <p className="error" role="alert">无法保存引导偏好</p>}
      </div>
      <div className="preferences-actions">
        <select aria-label="启动引导" value={mode ?? "once"} onChange={(e) => save(e.target.value)}>
          <option value="once">只引导一次</option>
          <option value="always">每次启动</option>
        </select>
        <button className="button-secondary" onClick={() => setOpen(true)}><Compass size={16} />重看引导</button>
      </div>
    </div>}
    {manual && <HoverTipSetting />}
    {open && createPortal(<Tour always={mode === "always"} failed={failed}
      onChange={(checked) => save(checked ? "always" : "once")} close={() => setOpen(false)} />, document.body)}
  </>;
}

function Tour({ always, failed, onChange, close }: {
  always: boolean; failed: boolean; onChange: (value: boolean) => void; close: () => void;
}) {
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, Icon, title, body] = steps[index];

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    panel.current?.focus();
    return () => node.close();
  }, []);

  useLayoutEffect(() => {
    const node = dialog.current!;
    const target = document.querySelector<HTMLElement>(`.app-sidebar [data-guide="${anchor}"]`);
    if (!target) return;
    const place = () => {
      const rect = target.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const top = Math.max(12, Math.min(center - 46, window.innerHeight - panel.current!.offsetHeight - 12));
      for (const [prop, value] of Object.entries({
        x: rect.left, y: rect.top, w: rect.width, h: rect.height, top, pointer: center - top,
      })) node.style.setProperty("--guide-" + prop, value + "px");
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(target);
    observer.observe(panel.current!);
    window.addEventListener("resize", place);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); };
  }, [anchor]);

  return <dialog ref={dialog} className="guide-tour" aria-label="方寸新手引导"
    onCancel={(e) => { e.preventDefault(); close(); }}
    onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
    <div className="guide-panel" ref={panel} tabIndex={-1}>
      <header><span>方寸指南　{index + 1} / {steps.length}</span><button onClick={close}>跳过</button></header>
      <div aria-live="polite" aria-atomic="true">
        <h2><Icon size={19} aria-hidden="true" />{title}</h2>
        <p>{body}</p>
      </div>
      <footer>
        <label>
          <button className="selection-switch" type="button" role="switch" aria-label="每次启动显示"
            aria-checked={always} onClick={() => onChange(!always)} />
          每次启动显示
        </label>
        {index > 0 && <button onClick={() => setIndex(index - 1)}>上一步</button>}
        <button className="button-primary" onClick={() => index + 1 === steps.length ? close() : setIndex(index + 1)}>
          {index + 1 === steps.length ? "完成" : "下一步"}
        </button>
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
