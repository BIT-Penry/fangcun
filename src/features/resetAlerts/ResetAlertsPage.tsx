import {
  BellRing, CalendarClock, Check, ChevronDown, ChevronRight, CircleCheck, ExternalLink,
  History, Megaphone, RefreshCw, SlidersHorizontal, Ticket, Volume2, X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { ToolPage } from "../tools/ToolPage";
import {
  dateLabel, forecast, forecastBound, keyOf, kind, noticePath, PlatformMark, platforms, stageKey,
  tools, UnreadDot, useForecastClock, useResetAlerts, type ResetEvent,
} from "./ResetAlerts";

const source = "https://airesetalert.com/";

function SettingsError() {
  const { state: { storageError, cacheReadFailed, enabled, muted }, run, configuring, configError } = useResetAlerts();
  if (!storageError && !configError) return null;
  const retry = storageError && !cacheReadFailed;
  return <div className="reset-error" role="alert">
    {configError || storageError}
    {retry && <>。当前设置仅本次运行生效，重启后可能按旧设置联网或弹窗。
      <button type="button" className="reset-link" disabled={configuring}
        onClick={() => run({ action: "configure", enabled, muted })}>{configuring ? "正在保存…" : "重试保存"}</button>
    </>}
  </div>;
}

function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return ref;
}

function ReminderSettings({ close }: { close: () => void }) {
  const { state: { enabled, muted, sound }, run, configuring } = useResetAlerts();
  const ref = useModal();
  return <dialog className="reset-dialog" aria-labelledby="reset-prefs" ref={ref} onCancel={close}>
    <header>
      <h2 id="reset-prefs"><SlidersHorizontal size={19} />提醒设置</h2>
      <button className="icon-button" aria-label="关闭设置" onClick={close}><X size={18} /></button>
    </header>
    <label>自动检查
      <button role="switch" className="selection-switch" aria-checked={enabled} aria-label="自动检查" aria-disabled={configuring}
        onClick={() => run({ action: "configure", enabled: !enabled, muted })} />
    </label>
    <p>方寸运行时每 5 分钟从 AI 哨兵获取公开公告，不读取个人账户。首次同步只载入记录。</p>
    <h3>平台弹窗</h3>
    {tools.map(tool => {
      const active = !muted.includes(tool);
      return <label key={tool}>
        <PlatformMark tool={tool} />{platforms[tool]}{tool === "antigravity" && <small>Antigravity</small>}
        <button className="selection-switch" role="switch" aria-label={platforms[tool] + " 弹窗"}
          disabled={!enabled} aria-disabled={configuring || !enabled} aria-checked={active}
          onClick={() => run({ action: "configure", enabled, muted: active ? [...muted, tool] : muted.filter(value => value !== tool) })} />
      </label>;
    })}
    <p role="status">{configuring ? "正在保存提醒设置…" : !enabled ? "自动检查和弹窗已暂停。你仍可手动刷新公告。"
      : muted.length === tools.length ? "所有平台已静音。方寸仅同步最新公告，不再弹窗。"
      : "切到其他应用时，桌面浮窗会显示 60 秒。未查看的提醒会在回到方寸时再弹一次。"}</p>
    <div className="reset-sound">
      <label>提示音
        <button role="switch" className="selection-switch" aria-label="提示音" aria-checked={!!sound} aria-disabled={configuring}
          onClick={() => run({ action: "configure", enabled, muted, sound: !sound })} />
      </label>
      <button className="reset-link" aria-label="试听提示音" onClick={() => run({ action: "testSound" })}><Volume2 size={15} />试听</button>
    </div>
    <p>收到新提醒时播放一次系统提示音，回到方寸时不再播放。</p>
    <SettingsError />
    <footer><button className="button-primary" onClick={close}>完成</button></footer>
  </dialog>;
}

function ReminderHistory({ close, unread }: { close: () => void; unread: Set<string> }) {
  const { state: { history = [], events }, run } = useResetAlerts();
  const ref = useModal();
  const navigate = useNavigate();
  const current = new Set(events.map(stageKey));
  const mark = (keys: string[]) => run({ action: "markRead", keys });
  return <dialog className="reset-dialog reset-history" ref={ref} aria-labelledby="reset-history" onCancel={close}>
    <header>
      <h2 id="reset-history"><History size={19} />提醒历史</h2>
      <button className="icon-button" aria-label="关闭历史" onClick={close}><X size={18} /></button>
    </header>
    <div className="reset-history-summary">
      <span role="status">{unread.size ? unread.size + " 条未读" : "暂无未读"} · 本机保留最近 500 条</span>
      <button className="reset-link" disabled={!unread.size} onClick={() => mark([...unread])}>全部标为已读</button>
    </div>
    <SettingsError />
    {!history.length ? <p className="reset-history-empty">暂无提醒。开启自动检查后，新收到的提醒会保存在这里。</p> :
      <ol aria-label="收到的提醒">
        {history.map(({ event, receivedAt, read }) => {
          const key = stageKey(event);
          const when = event.stage === "scheduled"
            ? event.forecastAt ? "预计 " + dateLabel(event.forecastAt) + forecastBound(event) : "时间待定"
            : dateLabel(event.completedAt ?? event.announcedAt);
          return <li key={key}>
            <PlatformMark tool={event.tool} />
            <div>
              <strong><UnreadDot count={read ? 0 : 1} />{platforms[event.tool]} · {kind(event)}</strong>
              <p>{[when, event.scope, event.occasion].filter(Boolean).join(" · ")}</p>
              <small>{dateLabel(receivedAt * 1000)} 收到 · {read ? "已读" : "未读"}</small>
            </div>
            <div className="reset-history-actions">
              {current.has(key) && <button className="reset-link" onClick={() =>
                navigate(noticePath(event), { replace: true })}>查看公告<ChevronRight size={14} /></button>}
              {!read && <button className="reset-link" onClick={() => mark([key])}>标为已读</button>}
            </div>
          </li>;
        })}
      </ol>}
  </dialog>;
}

function EventDetail({ item, open, mark }: { item: ResetEvent; open: (url: string) => void; mark?: () => void }) {
  const { sourceUrl } = item;
  const card = item.type === "reset_card";
  const pending = item.stage === "scheduled";
  const when = pending ? item.forecastAt : item.completedAt;
  const time = when ? new Date(when) : null;
  const Icon = pending ? CalendarClock : card ? Ticket : CircleCheck;
  const minutes = time ? Math.ceil((time.getTime() - Date.now()) / 60_000) : 0;
  const hours = Math.floor(minutes / 60);
  const horizon = minutes > 0
    ? "距预计时间约 " + (hours ? hours + " 小时" : "") + (minutes % 60 ? " " + (minutes % 60) + " 分钟" : "")
    : "预计时间已过，等待公告确认";
  const confirmed = !pending && item.completedAt !== item.announcedAt;
  return <article className="reset-detail" aria-label="公告详情">
    <div className="reset-moment" data-kind={pending ? "scheduled" : card ? "card" : "completed"}>
      <h2><PlatformMark tool={item.tool} />{platforms[item.tool]}
        {item.tool === "antigravity" && <small>Antigravity</small>}
        {mark && <button className="reset-link" onClick={mark}>标为已读</button>}
      </h2>
      <strong><Icon size={16} />{kind(item)}</strong>
      {time && when ? <time dateTime={when}>
        {time.getFullYear() !== new Date().getFullYear() && time.getFullYear() + "年"}
        {time.getMonth() + 1}月{time.getDate()}日
        <b>{dateLabel(when).split(" ")[1]}</b>{pending && forecastBound(item)}
      </time> : <b>时间待定</b>}
      <p>{pending ? (time ? horizon : "尚未公布具体时间") : card ? "需要在账户中自行兑换" : "公告已确认重置"}</p>
    </div>
    <div className="reset-facts">
      <dl>
        <dt>适用范围</dt><dd>{item.scope || "以公告原文为准"}</dd>
        {item.occasion && <><dt>相关事件</dt><dd>{item.occasion}</dd></>}
      </dl>
      <ol aria-label="公告时间线">
        <li><Megaphone size={16} />{confirmed || pending ? "首次公告" : "发布公告"}
          <time dateTime={item.announcedAt}>{dateLabel(item.announcedAt)}</time></li>
        {confirmed && item.completedAt && <li><CircleCheck size={16} />{card ? "确认发卡" : "确认重置"}
          <time dateTime={item.completedAt}>{dateLabel(item.completedAt)}</time></li>}
        {pending && <li><CalendarClock size={16} />{card ? "预计发卡" : "预计重置"}
          <span>{when ? dateLabel(when) + forecastBound(item) : "待公布"}</span></li>}
      </ol>
    </div>
    <footer>
      <p>时间按本机时区显示，实际额度以个人账户为准。</p>
      <div>
        {sourceUrl && <button className="button-secondary" onClick={() => open(sourceUrl)}>公告原帖<ExternalLink size={14} /></button>}
        <button className="reset-link" onClick={() => open(source + "reset/" + encodeURIComponent(item.id) + "/")}>AI 哨兵详情<ExternalLink size={14} /></button>
      </div>
    </footer>
  </article>;
}

export function ResetAlertsPage() {
  const { state, run, test, configuring } = useResetAlerts();
  const { checkedAt, enabled, muted, busy, error, events } = state;
  const { preference } = useBrowserPreference();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const platform = tools.find(tool => tool === params.get("tool"));
  const requested = params.get("type");
  const type = requested === "usage_reset" || requested === "reset_card" ? requested : "";
  const filter = (tool?: string, type?: string) => {
    const next = new URLSearchParams();
    if (tool) next.set("tool", tool);
    if (type) next.set("type", type);
    setParams(next, { replace: true });
  };
  const [settings, setSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const historyOpen = showHistory || params.get("history") === "1";
  const unread = new Set(state.history?.filter(r => !r.read).map(r => stageKey(r.event)));
  const mark = (item: ResetEvent) => run({ action: "markRead", keys: [stageKey(item)] });
  const closeHistory = () => {
    setShowHistory(false);
    if (params.has("history")) {
      const next = new URLSearchParams(params);
      next.delete("history");
      setParams(next, { replace: true });
    }
  };
  const [linkError, setLinkError] = useState(false);
  const [selection, setSelection] = useState("");
  const [limit, setLimit] = useState(24);
  const list = useRef<HTMLDivElement>(null);
  const focusedRow = useRef<HTMLButtonElement | null>(null);
  const filtered = events.filter(item => (!platform || item.tool === platform) && (!type || item.type === type));
  const scheduled = filtered.filter(item => item.stage === "scheduled").length;
  const requestedEvent = platform && params.get("event") ? platform + ":" + params.get("event") : "";
  const selectedIndex = Math.max(0, filtered.findIndex(item => keyOf(item) === (selection || requestedEvent)));
  const selected = filtered[selectedIndex];
  // Only an explicit link to this exact stage is a read. A later completion
  // can replace an open forecast without the user looking at the window.
  const requestedKey = requestedEvent + ":" + params.get("stage");
  const openedUnread = selected && !historyOpen && stageKey(selected) === requestedKey && unread.has(requestedKey);
  const readLocation = useRef<string | null>(null);
  useEffect(() => {
    if (!openedUnread || readLocation.current === location.key) return;
    readLocation.current = location.key;
    run({ action: "markRead", keys: [requestedKey] });
  }, [location.key, openedUnread, requestedKey, run]);
  useForecastClock(filtered, selected?.stage === "scheduled" && !!selected.forecastAt);
  // Keep the selected keyed row mounted if a newer announcement pushes it
  // across the page boundary while the user is navigating by keyboard.
  const visible = Math.max(limit, (Math.floor(selectedIndex / 24) + 1) * 24);
  const nextFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    const index = nextFocus.current;
    if (index === null) return;
    nextFocus.current = null;
    const next = list.current?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")[index];
    next?.focus();
    next?.click();
  }, [limit]);
  const firstUse = !enabled && !checkedAt && !events.length;
  const open = (url: string) => {
    setLinkError(false);
    void openExternalUrl(url, preference).catch(() => setLinkError(true));
  };
  useLayoutEffect(() => {
    setShowHistory(false);
    setSelection("");
    setLimit(24);
    if (list.current) list.current.scrollTop = 0;
    setLinkError(false);
  }, [location.key]);
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (focusedRow.current && !focusedRow.current.isConnected) {
      focusedRow.current = null;
      if (document.activeElement === document.body) row?.focus();
    } else if (requestedEvent && !selection && focusedRow.current === document.activeElement) {
      // A repeated notice can select another row without unmounting the old one.
      row?.focus({ preventScroll: true });
    }
    if (row && ((requestedEvent && !selection) || row === document.activeElement)) {
      row.scrollIntoView?.({ block: "nearest" });
    }
  }, [location.key, requestedEvent, selectedIndex, selection, events]);
  const last = checkedAt ? "上次同步 " + dateLabel(checkedAt * 1000) : "尚未同步";
  const automatic = enabled ? (muted.length === tools.length ? "所有平台已静音" : "每 5 分钟自动检查") : "自动检查已关闭";
  return <ToolPage id="reset-alerts" note={firstUse ? "跟踪 Codex、Gemini 和 Claude Code 的公开公告" : automatic + " · " + last} actions={
    <div className="reset-actions">
      <button className="button-secondary reset-test" title="测试提醒" aria-label="测试提醒" onClick={test}><BellRing size={15} /><span>测试提醒</span></button>
      <button className="button-secondary" onClick={() => setShowHistory(true)}>
        <History size={15} />提醒历史<UnreadDot count={unread.size} />
      </button>
      <button className="button-secondary" onClick={() => setSettings(true)}><SlidersHorizontal size={15} />提醒设置</button>
      {!firstUse && <button className="button-primary" disabled={busy} onClick={() => run({ action: "refresh" })}>
        <RefreshCw size={15} />{busy ? "检查中…" : "立即刷新"}
      </button>}
    </div>
  }>
    {error && <p className="reset-error" role="alert">{error}{events.length ? "，当前显示本机缓存。" : ""}</p>}
    {!settings && !historyOpen && <SettingsError />}
    {linkError && <p className="reset-error" role="alert">无法打开公告来源，请检查浏览器设置</p>}
    {!events.length ? <section className="reset-intro">
      <div>{tools.map(tool => <PlatformMark key={tool} tool={tool} />)}</div>
      <h2>{busy ? "正在获取公告…" : error ? "暂时无法获取公告" : firstUse ? "有重置消息时提醒我" : "暂无重置公告"}</h2>
      <p>从 AI 哨兵获取公开公告，不读取你的个人额度。开启后，方寸运行期间每 5 分钟检查一次。首次同步仅载入记录。</p>
      <p>新公告会在方寸内弹出，切到其他应用时显示桌面浮窗。</p>
      {firstUse && <div>
        <button className="button-secondary" disabled={busy} onClick={() => run({ action: "refresh" })}>仅检查一次</button>
        <button className="button-primary" disabled={busy || configuring} onClick={() => run({ action: "configure", enabled: true, muted })}>{configuring ? "正在保存…" : "开启自动检查"}</button>
      </div>}
      <button className="reset-link" onClick={() => open(source)}>查看 AI 哨兵<ExternalLink size={14} /></button>
    </section> : <section className="reset-workspace" aria-label="公告记录">
      <header>
        <div role="group" aria-label="筛选平台">
          {[undefined, ...tools].map(tool => <button key={tool ?? "all"} aria-pressed={platform === tool}
            onClick={() => filter(tool, type)}>
            {tool ? platforms[tool] : "全部"}
          </button>)}
        </div>
        <span className="reset-tally" role="status">共 {filtered.length} 条公告{scheduled > 0 && " · " + scheduled + " 条预告"}</span>
        <label><select aria-label="公告类型" value={type} onChange={e => filter(platform, e.target.value)}>
          <option value="">全部类型</option><option value="usage_reset">直接重置</option><option value="reset_card">重置卡</option>
        </select><ChevronDown size={14} /></label>
      </header>
      {selected ? <div className="reset-columns">
        <div className="reset-list" ref={list} role="group" aria-label="选择公告" aria-description="上下方向键切换记录">
          {filtered.slice(0, visible).map(item => {
            const active = selected === item;
            const date = item.completedAt ?? item.announcedAt;
            return <button key={keyOf(item)} aria-pressed={active}
              onFocus={event => { focusedRow.current = event.currentTarget; }}
              onBlur={event => { if (event.relatedTarget) focusedRow.current = null; }}
              onClick={() => {
                setSelection(keyOf(item));
                setLinkError(false);
                if (unread.has(stageKey(item))) mark(item);
              }}
              onKeyDown={event => {
                const button = event.currentTarget;
                const next = event.key === "ArrowDown" ? button.nextElementSibling : event.key === "ArrowUp" ? button.previousElementSibling : null;
                if (next instanceof HTMLButtonElement && next.hasAttribute("aria-pressed")) {
                  event.preventDefault();
                  next.focus();
                  next.click();
                }
              }} tabIndex={active ? 0 : -1}>
              <PlatformMark tool={item.tool} />
              <span>
                <strong>{platforms[item.tool]}<UnreadDot count={unread.has(stageKey(item)) ? 1 : 0} /><time dateTime={date}>{dateLabel(date, false)}</time></strong>
                <small><span className={item.stage === "scheduled" ? "reset-upcoming" : undefined}>{kind(item)}</span>
                  {" · "}{forecast(item) || item.occasion || item.scope || "查看公告"}</small>
              </span>
              {active ? <Check size={15} /> : <ChevronRight size={15} />}
            </button>;
          })}
          {filtered.length > visible && <button className="reset-link" onClick={() => { nextFocus.current = visible; setLimit(visible + 24); }}>查看更多<ChevronDown size={14} /></button>}
        </div>
        <EventDetail key={keyOf(selected)} item={selected} open={open} mark={unread.has(stageKey(selected)) ? () => mark(selected) : undefined} />
      </div> : <div className="reset-intro">
        <h2>暂无符合条件的公告</h2>
        <button className="reset-link" onClick={() => filter()}>查看全部公告</button>
      </div>}
    </section>}
    {settings && <ReminderSettings close={() => setSettings(false)} />}
    {historyOpen && <ReminderHistory close={closeHistory} unread={unread} />}
  </ToolPage>;
}
