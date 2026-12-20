import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Asterisk, BellOff, ChevronRight, Sparkle, SquareTerminal } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import "./resetAlerts.css";

export const platforms = { codex: "Codex", antigravity: "Gemini", "claude-code": "Claude Code" };
export type Platform = keyof typeof platforms;
export const tools = Object.keys(platforms) as Platform[];
const path = "/tools/reset-alerts";

export const keyOf = (item: ResetEvent) => item.tool + ":" + item.id;

function noticePath(item?: ResetEvent) {
  return item ? platformPath(item.tool) + "&event=" + encodeURIComponent(item.id) : path;
}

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
  cacheReadFailed?: boolean;
};
type Request = { action: "start" | "refresh" | "testDesktop" } | ({ action: "configure" } & Preferences);

const initial: Status = { events: [], busy: false, checkedAt: 0, enabled: false, muted: [], error: null, storageError: null };
const Context = createContext<{
  state: Status; run: (request: Request) => void; test: () => void;
  configuring: boolean; configError: string;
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
  if (item.stage !== "scheduled") return "";
  if (!item.forecastAt) return "时间待定";
  if (Date.parse(item.forecastAt) <= Date.now()) return compact ? "待确认" : "预计时间已过，待确认";
  return (compact ? "" : "预计 ") + dateLabel(item.forecastAt) + forecastBound(item);
}

export function forecastBound(item: ResetEvent) {
  return item.forecastBound === "before" ? " 前" : item.forecastBound === "after" ? " 后" : "";
}

// Wake at the next deadline. Only the detail view needs countdown ticks.
export function useForecastClock(events: ResetEvent[], countdown = false) {
  const [revision, tick] = useState(0);
  const now = Date.now();
  let next = Infinity;
  for (const event of events) {
    if (event.stage !== "scheduled" || !event.forecastAt) continue;
    const time = Date.parse(event.forecastAt);
    if (time > now && time < next) next = time;
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick(value => value + 1),
      Math.min(Math.max(0, next - Date.now()), countdown ? 30_000 : 2_147_483_647));
    return () => clearTimeout(timer);
  }, [next, countdown, revision]);
}

const editing = '[data-unsaved="true"], [data-save-pending="true"], [role="dialog"], dialog[open]';

function audible(items: ResetEvent[], state: Preferences) {
  return state.enabled ? items.filter(item => !state.muted.includes(item.tool)) : [];
}

function mergeNotices(items: ResetEvent[]) {
  const byKey = new Map<string, ResetEvent>();
  for (const item of items) {
    const key = keyOf(item);
    if (item.stage !== "scheduled" || byKey.get(key)?.stage !== "completed") byKey.set(key, item);
  }
  return [...byKey.values()];
}

export function ResetAlerts({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initial);
  const [pending, setPending] = useState<ResetEvent[] | null>(null);
  const [openRequested, setOpenRequested] = useState<{ key?: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [configError, setConfigError] = useState("");
  const [configuring, setConfiguring] = useState(false);
  const saving = useRef<Preferences | null>(null);
  const latestPreferences = useRef<Preferences>(initial);
  const navigate = useNavigate();

  const run = useCallback((request: Request) => {
    if (request.action === "configure") {
      // Each write contains all switches. Do not send a second snapshot based
      // on the previous settings, even if two clicks land in the same render.
      if (saving.current) return;
      saving.current = request;
      setConfiguring(true);
      setConfigError("");
    }
    void invoke("reset_alerts", { request }).catch((error) => {
      if (request.action === "configure" && saving.current === request) {
        saving.current = null;
        setConfiguring(false);
        setConfigError(typeof error === "string" ? error : "提醒设置未保存，请重试");
        return;
      }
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
        listen<Status>("reset-alerts-status", ({ payload }) => {
          const sent = saving.current;
          if (sent && sent.enabled === payload.enabled && sent.muted.length === payload.muted.length
            && sent.muted.every(tool => payload.muted.includes(tool))) {
            saving.current = null;
            setConfiguring(false);
          }
          latestPreferences.current = payload;
          setState(payload);
          setPending(old => {
            if (!old?.length) return old;
            const remaining = audible(old, payload);
            if (!remaining.length) return null;
            const keys = new Set(remaining.map(keyOf));
            return mergeNotices([...remaining, ...payload.events.filter(item => keys.has(keyOf(item)))]);
          });
        }, target),
        listen<ResetEvent[]>("reset-alerts-notice", ({ payload }) => {
          const incoming = audible(payload, latestPreferences.current);
          if (incoming.length) setPending(old => mergeNotices([...(old ?? []), ...incoming]));
        }, target),
        listen<string | null>("reset-alerts-open", ({ payload }) => setOpenRequested({ key: payload || undefined }), target),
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
    setOpenRequested(null);
    if (!document.querySelector(editing)) {
      const item = state.events.find(event => keyOf(event) === openRequested.key);
      navigate(noticePath(item));
      if (openRequested.key && !item) setNotice("该公告已不在记录中，已打开全部公告");
    } else {
      setNotice("请先保存或关闭当前内容，再到工具箱查看额度重置提醒");
    }
  }, [openRequested, navigate, state.events]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  return <Context.Provider value={{ state, run, configuring, configError, test: () => setPending([]) }}>
    {children}
    {pending && !configuring && <ResetDialog items={pending} close={() => setPending(null)}
      view={() => setOpenRequested({ key: pending.length === 1 ? keyOf(pending[0]) : undefined })} />}
    {notice && <div className="app-notice" role="status">{notice}</div>}
  </Context.Provider>;
}

function ResetDialog({ items, close, view }: { items: ResetEvent[]; close: () => void; view: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { run } = useResetAlerts();
  useForecastClock(items);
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
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-unsaved", "data-save-pending", "open", "role"] });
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
        : <button className="button-primary" onClick={() => {
          close();
          view();
        }}>查看记录</button>}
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
  const { events, checkedAt, busy, error, enabled, muted, storageError, cacheReadFailed } = useContext(Context)?.state ?? initial;
  useForecastClock(events);
  const status = storageError ? (cacheReadFailed ? "读取设置失败" : "设置未保存")
    : error ? (events.length ? "仅缓存" : "检查失败")
    : !enabled ? (checkedAt ? "已暂停" : "设置提醒")
    : !checkedAt ? (busy ? "检查中…" : "待检查")
    : muted.length === tools.length ? "仅同步 · 全部静音"
    : muted.length ? `${muted.length} 个平台已静音` : "自动检查已开启";
  return <section className="reset-home" aria-label="额度重置动态">
    <Link to={path}>
      <img src="/tool-art/reset-alerts.svg" width={32} height={32} alt="" />
      <span><strong>额度重置提醒<ChevronRight size={14} /></strong><small>{status}</small></span>
    </Link>
    {tools.map(tool => {
      const item = events.find(event => event.tool === tool);
      const expected = item && forecast(item, true);
      const silent = enabled && muted.includes(tool);
      const hint = item ? [item.scope, forecast(item)] : ["查看" + platforms[tool] + "公告"];
      return <Link key={tool} to={platformPath(tool)}
        title={[silent && "弹窗已静音", ...hint].filter(Boolean).join(" · ")}>
        <PlatformMark tool={tool} />
        <span>
          <strong>
            {platforms[tool]}
            {silent && <>
              <BellOff className="reset-muted" size={14} aria-hidden="true" />
              <span className="sr-only">弹窗已静音</span>
            </>}
          </strong>
          {item && <small className={item.stage === "scheduled" ? "reset-upcoming" : undefined}>
            <span>{kind(item)}</span>{" "}
            {expected ? <span>{expected}</span>
              : <time dateTime={item.completedAt ?? item.announcedAt}>{dateLabel(item.completedAt ?? item.announcedAt, false)}</time>}
          </small>}
        </span>
      </Link>;
    })}
  </section>;
}
