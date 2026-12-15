import { isWindows } from "../../shared/platform";
import { Clock3, Download, RefreshCw } from "lucide-react";
import appIcon from "../../../src-tauri/icons/128x128.png";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";

interface Release { version: string; notes: string }
interface State {
  release?: Release;
  busy?: string;
  ready?: boolean;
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
  if (state.busy) return;
  const { release } = state;
  update({ ...state, error: undefined, busy: { check: "检查中…", download: "下载并校验中…", install: "安装中…" }[action] });
  try {
    if (action === "check") {
      const next = await invoke<Release | null>("check_release");
      preference("last", String(Date.now()));
      update({ checked: true, release: next ?? undefined, notify: automatic && !!next });
      if (next && preference("download") === "true") await run("download", automatic);
    } else if (release) {
      await invoke(action + "_release", { version: release.version });
      update({ release, ready: true, notify: automatic });
    }
  } catch (err) {
    update({ ...state, busy: undefined, error: typeof err === "string" ? err : "更新失败，请稍后重试" });
  }
}

export function UpdateNotice() {
  const current = useSyncExternalStore(subscribe, () => state);
  const { pathname, hash } = useLocation();
  const about = pathname === "/settings" && hash === "#about";
  useEffect(() => {
    if (!isWindows() && "__TAURI_INTERNALS__" in window && preference("check") !== "false"
      && Date.now() - Number(preference("last")) >= 86400000) void run("check", true);
  }, []);
  useEffect(() => {
    if (about && current.notify) update({ ...state, notify: false });
  }, [about, current.notify]);
  if (about || !current.notify || !current.release || current.busy) return null;
  return <div className="app-notice library-saved-notice" role="status">
    <Link to="/settings#about">方寸 {current.release.version} {current.ready ? "已下载" : "可更新"} · 查看</Link>
    <button onClick={() => update({ ...state, notify: false })}>稍后</button>
  </div>;
}

export function UpdateSettings({ version, onRetry }: { version?: string; onRetry?: () => void }) {
  const { release, busy, error, ready, checked } = useSyncExternalStore(subscribe, () => state);
  const [check, setCheck] = useState(() => preference("check") !== "false");
  const [download, setDownload] = useState(() => preference("download") === "true");
  const [failed, setFailed] = useState(false);
  const status = busy || (ready ? "已通过签名校验" : checked && !release ? "已是最新版本" : "");

  return <>
    <div className="preferences-product">
      <img src={appIcon} alt="" />
      <div>
        <h2>方寸 Fangcun</h2>
        <div className="about-version">
          <span>{version ? `版本 ${version}` : onRetry ? "无法读取版本信息" : "正在读取版本信息…"}</span>
          {onRetry && <button type="button" onClick={onRetry}>重新读取</button>}
          {isWindows() ? <span>Windows 预览版 · 手动更新</span> : <button type="button" disabled={!!busy} onClick={() => {
            if (ready && !window.confirm("请先保存正在编辑的内容。现在安装并重启方寸？")) return;
            void run(ready ? "install" : release ? "download" : "check");
          }}>
            {release ? <Download size={15} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {ready ? "安装并重启" : release ? "下载更新" : "检查更新"}
          </button>}
        </div>
      </div>
    </div>
    {!isWindows() && <section className="about-updates" aria-label="软件更新">
      {(release || error || status) && <div className="about-update-status">
        {release && <h2>新版本 {release.version}</h2>}
        {release?.notes && <p>{release.notes}</p>}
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
