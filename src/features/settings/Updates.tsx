import { confirmAction } from "../../shared/confirmAction";
import { macAppStore } from "../../shared/distribution";
import { isWindows } from "../../shared/platform";
import { CheckCircle2, Clock3, Download, Pause, Play, RefreshCw } from "lucide-react";
import appIcon from "../../../src-tauri/icons/128x128.png";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

interface Transfer {
  version: string;
  phase: "connecting" | "downloading" | "verifying" | "retrying" | "paused" | "failed";
  downloaded: number;
  total: number | null;
  bytesPerSecond: number;
  attempt: number;
  maxAttempts: number;
  message: string | null;
}

interface Release {
  version: string;
  notes: string;
  retained?: Pick<Transfer, "downloaded" | "total">;
}
interface State {
  release?: Release;
  busy?: "check" | "download" | "install";
  progress?: Transfer;
  pausing?: boolean;
  ready?: boolean;
  awaitingRestart?: boolean;
  error?: string;
  checked?: boolean;
  notify?: boolean;
}

let state: State = {};
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function update(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}
function preference(key: string, value?: string) {
  try {
    if (value !== undefined) localStorage.setItem("fangcun.update." + key, value);
    return localStorage.getItem("fangcun.update." + key);
  } catch { return null; }
}

async function run(action: "check" | "download" | "install", automatic = false) {
  if (state.busy || state.awaitingRestart) return;
  const { release } = state;
  update({ ...state, error: undefined, busy: action, pausing: false });
  let off: UnlistenFn | undefined;
  try {
    if (action === "check") {
      const next = await invoke<Release | null>("check_release");
      preference("last", String(Date.now()));
      // A version can be republished. Only the backend can confirm that the
      // signed archive still matches the bytes in memory.
      const previous = state.progress;
      const progress = next?.retained && previous?.version === next.version &&
        (previous.phase === "paused" || (previous.phase === "failed" && next.retained.downloaded > 0))
        ? { ...previous, ...next.retained } : undefined;
      update({ checked: true, release: next ?? undefined, progress, notify: automatic && !!next });
      if (next && !progress && preference("download") === "true") await run("download", automatic);
    } else if (release) {
      if (action === "download" && "__TAURI_INTERNALS__" in window) {
        // Subscribe before starting the transfer. The user can leave About and return mid-download.
        off = await listen<Transfer>("fangcun-update-progress", ({ payload }) => {
          if (state.busy === "download" && payload.version === release.version) {
            update({ ...state, progress: payload });
          }
        }, { target: "main" }).catch(() => { throw new Error("无法监听更新进度，请重新打开方寸"); });
      }
      const result = await invoke(action + "_release", { version: release.version });
      if (action === "install" && result === "awaitingRestart") {
        update({ release, awaitingRestart: true, notify: true });
        return;
      }
      update({ release, ready: true, notify: automatic || action === "download" });
    }
  } catch (err) {
    const message = typeof err === "string" ? err : err instanceof Error ? err.message : "更新失败，请稍后重试";
    const paused = message === "下载已暂停";
    const progress = state.progress;
    update({ ...state, busy: undefined, pausing: false, error: paused ? undefined : message,
      progress: action === "download" && progress ? { ...progress, phase: paused ? "paused" : "failed" } : progress,
      notify: action === "download" && !paused });
  } finally {
    off?.();
  }
}

async function pause() {
  if (state.busy !== "download" || state.pausing) return;
  update({ ...state, pausing: true });
  try { await invoke("cancel_release"); }
  catch {
    if (state.busy === "download") update({ ...state, pausing: false, error: "暂停失败，请重试" });
  }
}

function formatSize(bytes: number) {
  if (bytes < 1000) return bytes + " B";
  if (bytes < 1_000_000) return (bytes / 1000).toFixed(1) + " KB";
  return (bytes / 1_000_000).toFixed(1) + " MB";
}

function TransferStatus({ progress, pausing }: { progress: Transfer; pausing?: boolean }) {
  const { phase, downloaded, total, bytesPerSecond, message, attempt, maxAttempts } = progress;
  const percent = total ? Math.min(100, Math.floor(downloaded * 100 / total)) : undefined;
  const active = phase === "downloading" || phase === "connecting" || phase === "retrying";
  const label = phase === "retrying" ? "即将重试（" + (attempt + 1) + "/" + maxAttempts + "）"
    : phase === "connecting" ? "正在连接 GitHub…" : phase === "verifying" ? "正在校验签名…"
    : phase === "paused" ? "下载已暂停" : phase === "failed" ? "已保留进度" : "正在下载";
  const retained = !active && phase !== "verifying" && downloaded > 0;
  if (phase === "failed" && !retained) return null;
  return <div className="update-transfer">
    <div className="update-transfer-line">
      <span role="status">{label}</span>
      <span>{formatSize(downloaded)}{total ? " / " + formatSize(total) : ""}</span>
      {phase === "downloading" && bytesPerSecond > 0 && <span>{formatSize(bytesPerSecond)}/s</span>}
      {percent !== undefined && <strong>{percent}%</strong>}
      {active && <button type="button" onClick={() => void pause()} disabled={pausing}>
        <Pause size={14} aria-hidden="true" />{pausing ? "正在暂停…" : "暂停下载"}</button>}
    </div>
    <progress aria-label="更新包下载进度" max={total || 1} value={total ? downloaded : undefined} />
    {phase === "retrying" && message && <small>{message.split("，")[0]}</small>}
    {retained && <small>本次打开方寸期间可继续下载，退出后需重新下载。</small>}
  </div>;
}

export function UpdateNotice() {
  const current = useSyncExternalStore(subscribe, () => state);
  const { pathname, hash } = useLocation();
  const [blocked, setBlocked] = useState(false);
  const about = pathname === "/settings" && hash === "#about";
  useEffect(() => {
    if (!macAppStore && !isWindows() && "__TAURI_INTERNALS__" in window && preference("check") !== "false"
      && Date.now() - Number(preference("last")) >= 86400000) void run("check", true);
  }, []);
  useEffect(() => {
    if (macAppStore || about || !current.notify) setBlocked(false);
    if (about && current.notify) update({ ...state, notify: false });
  }, [about, current.notify]);
  if (about || !current.notify || !current.release || current.busy) return null;
  return <div className="app-notice library-saved-notice" role="status">
    <Link to="/settings#about" onClick={event => {
      if (event.defaultPrevented) return;
      if (document.querySelector('[data-unsaved="true"], [data-save-pending="true"], [role="dialog"], dialog[open]')) {
        event.preventDefault();
        setBlocked(true);
      }
    }}>{blocked ? "请先保存或关闭当前编辑，再查看更新" :
      "方寸 " + current.release.version + (current.awaitingRestart ? " 已安装，请保存后重新打开" : current.ready ? " 已下载" : current.error ? " 下载失败" : " 可更新") + " · 查看"}</Link>
    <button onClick={() => update({ ...state, notify: false })}>稍后</button>
  </div>;
}

export function UpdateSettings({ version, onRetry }: { version?: string; onRetry?: () => void }) {
  const { release, busy, error, ready, awaitingRestart, checked, progress, pausing } = useSyncExternalStore(subscribe, () => state);
  const [check, setCheck] = useState(() => preference("check") !== "false");
  const [download, setDownload] = useState(() => preference("download") === "true");
  const [failed, setFailed] = useState(false);
  const status = awaitingRestart ? "安装完成。请保存正在编辑的内容，退出并重新打开方寸以使用新版。"
    : busy === "check" ? "正在检查更新…" : busy === "install" ? "正在安装…"
    : busy === "download" && !progress ? "正在准备下载…" : ready ? "已通过签名校验"
    : checked && !release ? "已是最新版本" : "";
  const resume = progress?.phase === "paused" || Boolean(progress?.downloaded && progress.phase === "failed");

  return <>
    <div className="preferences-product">
      <img src={appIcon} alt="" />
      <div>
        <h2>方寸 Fangcun</h2>
        <div className="about-version">
          <span>{version ? `版本 ${version}` : onRetry ? "无法读取版本信息" : "正在读取版本信息…"}</span>
          {onRetry && <button type="button" onClick={onRetry}>重新读取</button>}
          {macAppStore ? <span>由 Mac App Store 管理更新</span> : isWindows() ? <span>Windows · 手动更新</span> : !ready && !awaitingRestart && <button type="button" disabled={!!busy} onClick={() => {
            void run("check");
          }}>
            <RefreshCw size={14} aria-hidden="true" />检查更新
          </button>}
        </div>
      </div>
    </div>
    {!macAppStore && !isWindows() && <section className="about-updates" aria-label="软件更新">
      {(release || error || status) && <div className="about-update-status">
        {release && <div className="update-head">
          <h2>新版本 {release.version}</h2>
          {!busy && !awaitingRestart && <button type="button" className="button-primary" onClick={async () => {
            if (ready && !await confirmAction("请先保存正在编辑的内容。现在安装并重启方寸？")) return;
            void run(ready ? "install" : "download");
          }}>
            {ready ? <CheckCircle2 size={15} /> : resume ? <Play size={15} /> : <Download size={15} />}
            {ready ? "安装并重启" : resume ? "继续下载" : "下载更新"}
          </button>}
        </div>}
        {release?.notes && <p>{release.notes}</p>}
        {progress && <TransferStatus progress={progress} pausing={pausing} />}
        {error ? <p role="alert" className="error">{error}</p> : status && <p role="status">{status}</p>}
      </div>}
      {([
        ["check", "启动时检查更新", Clock3, check, setCheck],
        ["download", "自动下载新版本", Download, download, setDownload],
      ] as const).map(([key, label, Icon, enabled, setEnabled]) => (
        <label key={key} className="about-option">
          <Icon size={18} aria-hidden="true" />
          <span>{label}</span>
          {key === "check" && <span className="about-frequency" id="check-frequency">每天一次</span>}
          <button type="button" role="switch" aria-label={label} aria-checked={enabled}
            aria-describedby={key === "check" ? "check-frequency" : undefined}
            className="selection-switch" onClick={() => {
              const saved = preference(key, String(!enabled)) !== null;
              setFailed(!saved);
              if (saved) setEnabled(!enabled);
            }} />
        </label>
      ))}
      {failed && <p role="alert" className="error">无法保存更新偏好</p>}
    </section>}
  </>;
}
