import {
  BellRing, CalendarClock, Check, ChevronDown, ChevronRight, CircleCheck, ExternalLink,
  Megaphone, RefreshCw, SlidersHorizontal, Ticket, X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { ToolPage } from "../tools/ToolPage";
import {
  dateLabel, forecast, forecastBound, keyOf, kind, PlatformMark, platforms, tools, useForecastClock, useResetAlerts, type ResetEvent,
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

function ReminderSettings({ close }: { close: () => void }) {
  const { state: { enabled, muted }, run, configuring } = useResetAlerts();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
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
      : "已开启弹窗的平台有新公告时会在方寸内提醒。切到其他应用时，桌面浮窗会显示 15 秒。"}</p>
    <SettingsError />
    <footer><button className="button-primary" onClick={close}>完成</button></footer>
  </dialog>;
}

function EventDetail({ item, open }: { item: ResetEvent; open: (url: string) => void }) {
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
      <button className="button-secondary" onClick={test}><BellRing size={15} />测试提醒</button>
      <button className="button-secondary" onClick={() => setSettings(true)}><SlidersHorizontal size={15} />提醒设置</button>
      {!firstUse && <button className="button-primary" disabled={busy} onClick={() => run({ action: "refresh" })}>
        <RefreshCw size={15} />{busy ? "检查中…" : "立即刷新"}
      </button>}
    </div>
  }>
    {error && <p className="reset-error" role="alert">{error}{events.length ? "，当前显示本机缓存。" : ""}</p>}
    {!settings && <SettingsError />}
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
              onClick={() => { setSelection(keyOf(item)); setLinkError(false); }}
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
                <strong>{platforms[item.tool]}<time dateTime={date}>{dateLabel(date, false)}</time></strong>
                <small><span className={item.stage === "scheduled" ? "reset-upcoming" : undefined}>{kind(item)}</span>
                  {" · "}{forecast(item) || item.occasion || item.scope || "查看公告"}</small>
              </span>
              {active ? <Check size={15} /> : <ChevronRight size={15} />}
            </button>;
          })}
          {filtered.length > visible && <button className="reset-link" onClick={() => { nextFocus.current = visible; setLimit(visible + 24); }}>查看更多<ChevronDown size={14} /></button>}
        </div>
        <EventDetail key={keyOf(selected)} item={selected} open={open} />
      </div> : <div className="reset-intro">
        <h2>暂无符合条件的公告</h2>
        <button className="reset-link" onClick={() => filter()}>查看全部公告</button>
      </div>}
    </section>}
    {settings && <ReminderSettings close={() => setSettings(false)} />}
  </ToolPage>;
}
