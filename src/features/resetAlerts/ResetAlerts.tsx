import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Asterisk, ChevronRight, Sparkle, SquareTerminal } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import "./resetAlerts.css";

export const platforms = { codex: "Codex", antigravity: "Gemini", "claude-code": "Claude Code" };
export type Platform = keyof typeof platforms;
export const tools = Object.keys(platforms) as Platform[];
const path = "/tools/reset-alerts";

export interface ResetEvent {
  id: string;
  tool: Platform;
  type: "usage_reset" | "reset_card";
  stage: "scheduled" | "completed";
  scope: string;
  occasion: string;
  announcedAt: string;
  completedAt: string | null;
  forecastAt: string | null;
  forecastBound: string | null;
  sourceUrl: string | null;
}

type Preferences = { enabled: boolean; muted: Platform[] };
type Status = Preferences & {
  events: ResetEvent[];
  checkedAt: number;
  busy: boolean;
  error: string | null;
  storageError: string | null;
};
type Request = { action: "start" | "refresh" | "testDesktop" } | ({ action: "configure" } & Preferences);

const initial: Status = { events: [], busy: false, checkedAt: 0, enabled: false, muted: [], error: null, storageError: null };
const Context = createContext<{
  state: Status; run: (request: Request) => void; test: () => void;
} | null>(null);

export function useResetAlerts() {
  const alerts = useContext(Context);
  if (!alerts) throw new Error("额度重置提醒未初始化");
  return alerts;
}

export function kind(item: ResetEvent) {
  const card = item.type === "reset_card";
  return item.stage === "scheduled" ? (card ? "发卡预告" : "重置预告") : (card ? "重置卡已发放" : "重置已完成");
}

export function dateLabel(value: string | number, withTime = true) {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = date.getFullYear() === new Date().getFullYear() ? "" : date.getFullYear() + "/";
  return year + (date.getMonth() + 1) + "/" + pad(date.getDate()) +
    (withTime ? " " + pad(date.getHours()) + ":" + pad(date.getMinutes()) : "");
}

export function forecast(item: ResetEvent, compact = false) {
  if (item.stage !== "scheduled" || !item.forecastAt) return "";
  if (Date.parse(item.forecastAt) < Date.now()) return compact ? "待确认" : "预计时间已过，待确认";
  return (compact ? "" : "预计 ") + dateLabel(item.forecastAt) + forecastBound(item);
}

export function forecastBound(item: ResetEvent) {
  return item.forecastBound === "before" ? " 前" : item.forecastBound === "after" ? " 后" : "";
}

const editing = '[data-unsaved="true"], [role="dialog"], dialog[open]';

export function ResetAlerts({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initial);
  const [pending, setPending] = useState<ResetEvent[] | null>(null);
  const [openRequested, setOpenRequested] = useState(false);
  const [notice, setNotice] = useState("");
  const navigate = useNavigate();

  const run = useCallback((request: Request) => {
    void invoke("reset_alerts", { request }).catch((error) => {
      setState(old => ({ ...old, error: typeof error === "string" ? error : "无法连接方寸的提醒服务" }));
    });
  }, []);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let disposed = false;
    const cleanup: UnlistenFn[] = [];
    async function start() {
      const target = { target: "main" };
      const registrations = [
        listen<Status>("reset-alerts-status", ({ payload }) => setState(payload), target),
        listen<ResetEvent[]>("reset-alerts-notice", ({ payload }) => {
          setPending(old => [...(old ?? []), ...payload]);
        }, target),
        listen("reset-alerts-open", () => setOpenRequested(true), target),
        listen<string>("reset-alerts-hint", ({ payload }) => setNotice(payload), target),
        listen("reset-alerts-test-visible", () => setNotice("测试浮窗已显示，15 秒后自动关闭"), target),
      ];
      await Promise.all(registrations.map(async registration => {
        const off = await registration;
        if (disposed) off();
        else cleanup.push(off);
      }));
      if (!disposed) run({ action: "start" });
    }
    void start().catch(() => {
      if (!disposed) setState(old => ({ ...old, error: "重置提醒启动失败，请重新打开方寸" }));
    });
    return () => { disposed = true; cleanup.forEach(off => off()); };
  }, [run]);

  useEffect(() => {
    if (!openRequested) return;
    setOpenRequested(false);
    if (!document.querySelector(editing)) {
      navigate(path);
    } else {
      setNotice("请先保存或关闭当前内容，再到工具箱查看额度重置提醒");
    }
  }, [openRequested, navigate]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  return <Context.Provider value={{ state, run, test: () => setPending([]) }}>
    {children}
    {pending && <ResetDialog items={pending} close={() => setPending(null)} />}
    {notice && <div className="app-notice" role="status">{notice}</div>}
  </Context.Provider>;
}

function ResetDialog({ items, close }: { items: ResetEvent[]; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { run } = useResetAlerts();
  const navigate = useNavigate();
  const test = items.length === 0;

  useEffect(() => {
    const dialog = ref.current!;
    // Leave an editor or another modal in control until its owner closes it.
    const observer = new MutationObserver(show);
    function show() {
      if (document.querySelector(editing)) return;
      observer.disconnect();
      dialog.showModal();
    }
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-unsaved", "open", "role"] });
    show();
    return () => { observer.disconnect(); dialog.close(); };
  }, []);

  return <dialog ref={ref} className="reset-dialog" aria-labelledby="reset-title" onCancel={close}>
    <h2 id="reset-title"><img src="/tool-art/reset-alerts.svg" width={32} height={32} alt="" />额度重置提醒{test && " · 测试"}</h2>
    {test ? <p>这是前台提醒的示例。点击「测试桌面浮窗」，可在主屏幕右上角预览后台提醒。</p> :
      items.map(item => <div key={item.tool + item.id + item.stage}>
        <strong><PlatformMark tool={item.tool} />{platforms[item.tool]} · {kind(item)}</strong>
        <p>{[forecast(item) || dateLabel(item.completedAt ?? item.announcedAt), item.scope, item.occasion].filter(Boolean).join(" · ")}</p>
      </div>)}
    {!test && <p>公开公告仅供参考，个人额度以账户显示为准。</p>}
    <footer>
      <button className="button-secondary" onClick={close}>知道了</button>
      {test ? <button className="button-primary" onClick={() => { close(); run({ action: "testDesktop" }); }}>测试桌面浮窗</button>
        : <button className="button-primary" onClick={() => { close(); navigate(items.length === 1 ? platformPath(items[0].tool) : path); }}>查看记录</button>}
    </footer>
  </dialog>;
}

export function PlatformMark({ tool }: { tool: Platform }) {
  const Icon = tool === "codex" ? SquareTerminal : tool === "antigravity" ? Sparkle : Asterisk;
  return <span className="reset-mark" data-platform={tool} aria-hidden="true">
    <Icon size={tool === "claude-code" ? 22 : 17} strokeWidth={2.2} />
  </span>;
}

function platformPath(tool: Platform) {
  return path + "?tool=" + tool;
}

export function HomeResetSummary() {
  const { events, checkedAt, busy, error, enabled, storageError } = useContext(Context)?.state ?? initial;
  const status = error || storageError ? (events.length ? "仅缓存" : "检查失败")
    : !enabled ? (checkedAt ? "已暂停" : "设置提醒") : !checkedAt ? (busy ? "检查中…" : "待检查") : "";
  return <section className="reset-home" aria-label="额度重置动态">
    <Link to={path}>
      <img src="/tool-art/reset-alerts.svg" width={32} height={32} alt="" />
      <span><strong>额度重置提醒<ChevronRight size={14} /></strong>{status && <small>{status}</small>}</span>
    </Link>
    {tools.map(tool => {
      const item = events.find(event => event.tool === tool);
      const expected = item && forecast(item, true);
      return <Link key={tool} to={platformPath(tool)}
        title={item ? [item.scope, forecast(item)].filter(Boolean).join(" · ") : "查看" + platforms[tool] + "公告"}>
        <PlatformMark tool={tool} />
        <span><strong>{platforms[tool]}</strong>
          {item && <small className={item.stage === "scheduled" ? "reset-upcoming" : undefined}>
            {kind(item)} {expected || <time dateTime={item.completedAt ?? item.announcedAt}>{dateLabel(item.completedAt ?? item.announcedAt, false)}</time>}
          </small>}
        </span>
      </Link>;
    })}
  </section>;
}
