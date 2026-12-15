import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronDown, Copy, ExternalLink, Eye, EyeOff, Globe2, LoaderCircle, RotateCcw } from "lucide-react";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { ToolPage } from "./ToolPage";
import "./ip.css";

type Report = {
  ip_info: { ip: string; country?: string | null; city?: string | null; org?: string | null; asn?: string | null };
  reputation?: string | null;
  score?: number | null;
  verdict?: string | null;
  is_vpn?: boolean | null;
  is_proxy?: boolean | null;
  is_hosting?: boolean | null;
  is_relay?: boolean | null;
  is_tor?: boolean | null;
  probe_pending?: boolean | null;
  request_id?: string | null;
};

function describe(report: Report) {
  if (!report.probe_pending) {
    switch (report.reputation) {
      case "allowlist": return ["未见近期滥用", "IPLogs 将此出口列入允许名单。"];
      case "greylist": return ["未见近期滥用", "IPLogs 灰名单也包括代理或托管网络。"];
      case "blocklist": return ["存在近期滥用记录", "共享出口的记录可能来自其他用户。"];
    }
  }
  return ["暂无结论", "IPLogs 暂未给出完整的信誉分类。"];
}

function networkType(report: Report) {
  const flags = [
    report.is_hosting && "数据中心", report.is_vpn && "VPN", report.is_proxy && "代理",
    report.is_relay && "中继", report.is_tor && "Tor",
  ];
  return flags.filter(Boolean).join(" · ") || "未标记";
}

function ProxyScore({ report }: { report: Report }) {
  const { score, verdict, probe_pending } = report;
  const points = !probe_pending && typeof score === "number" && score >= 0 && score <= 1
    ? Math.round(score * 100) : null;
  const label = verdict === "clean" ? "特征较弱" : verdict === "suspicious" ? "有部分特征"
    : verdict === "vpn_likely" ? "特征较明显" : verdict === "vpn_detected" ? "特征明显" : "";
  return <div className="ip-score">
    <dt>代理特征</dt>
    <dd>{points === null ? probe_pending ? "待定" : "未提供" : <>
      <strong>{points} / 100</strong>
      <meter min={0} max={100} value={points} aria-label="代理特征强度" />
      {label}
    </>}</dd>
  </div>;
}

export function IpPage() {
  const { preference } = useBrowserPreference();
  const [result, setResult] = useState<(Report & { time: string; comparison: string }) | null>(null);
  const lastAddress = useRef("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);
  const [copyState, setCopyState] = useState("");
  const [linkError, setLinkError] = useState(false);

  async function check() {
    setResult(null);
    setVisible(false);
    setCopyState("");
    setError("");
    setBusy(true);
    try {
      const report = await invoke<Report>("check_ip_reputation");
      const comparison = !lastAddress.current ? "" : lastAddress.current === report.ip_info.ip ? "出口未变" : "出口已变化";
      lastAddress.current = report.ip_info.ip;
      setResult({ ...report, comparison, time: new Date().toLocaleString("zh-CN", { hour12: false }) });
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "查询失败，请稍后重试");
    } finally { setBusy(false); }
  }

  function openInfo(path: "docs" | "privacy" | "compare") {
    setLinkError(false);
    void openExternalUrl(path === "compare" ? "https://ip.sb/" : "https://iplogs.com/" + path, preference).catch(() => setLinkError(true));
  }

  const info = result?.ip_info;
  const [title, detail] = result ? describe(result) : [
    busy ? "正在查询当前出口…" : error ? "未能完成查询" : "检查当前网络出口",
    error || "查看代理特征和近期滥用记录。切换节点后可再次检测，对比出口是否变化。",
  ];

  return <ToolPage id="ip" actions={
    <div className="ip-links">
      <button className="ip-link" onClick={() => openInfo("docs")}>IPLogs 数据说明 <ExternalLink size={14} /></button>
      <button className="button-secondary" onClick={() => openInfo("compare")}>用 IP.SB 对照 <ExternalLink size={14} /></button>
    </div>
  }>
    <section className="ip-panel" aria-label="本机 IP 纯净度">
      <div className="ip-summary">
        <div role="status">
          <h2>{title}</h2>
          <p>{detail}</p>
        </div>
        <button type="button" className="button-primary" onClick={() => void check()} disabled={busy} aria-describedby="ip-notice">
          {busy ? <LoaderCircle size={16} /> : result || error ? <RotateCcw size={16} /> : <Globe2 size={16} />}
          {busy ? "查询中…" : result || error ? "重新检测" : "检测本机 IP"}
        </button>
      </div>
      {result && info && <dl className="ip-report">
        <div className="ip-address">
          <dt>公网 {info.ip.includes(":") ? "IPv6" : "IPv4"}</dt>
          <dd>
            <strong>{visible ? info.ip : "••••  ••••"}</strong>
            <button className="icon-button" aria-label={visible ? "隐藏 IP" : "显示 IP"} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
            {result.comparison && <span className="ip-comparison">{result.comparison}</span>}
            <button className="ip-link" onClick={async () => {
              try { await navigator.clipboard.writeText(info.ip); setCopyState("已复制"); }
              catch { setCopyState("复制失败"); }
            }}>{copyState === "已复制" ? <Check size={15} /> : <Copy size={15} />}
              <span aria-live="polite">{copyState || "复制 IP"}</span>
            </button>
          </dd>
        </div>
        <ProxyScore report={result} />
        <div><dt>出口类型</dt><dd>{networkType(result)}</dd></div>
        <div><dt>大致位置</dt><dd>{[info.country, info.city].filter(Boolean).join(" · ") || "未知"}</dd></div>
        <div><dt>网络归属</dt><dd>{[info.org, info.asn].filter(Boolean).join(" · ") || "未知"}</dd></div>
        <div><dt>信誉分类</dt><dd>{result.probe_pending ? "待定" : result.reputation || "未提供"}</dd></div>
        <div><dt>查询时间</dt><dd>{result.time}</dd></div>
      </dl>}
      <details className="ip-method">
        <summary>如何看结果<ChevronDown size={15} aria-hidden="true" /></summary>
        <p>IPLogs 的代理特征分按百分制显示，分数越高，代理特征越明显。滥用记录单独判断。</p>
        <p>方寸检测的是访问 IPLogs 时的出口。使用 Clash 分流时，浏览器访问 IP.SB 可能走另一个出口，请先核对 IP。</p>
        {result?.request_id && <p>IPLogs 查询编号　{result.request_id}</p>}
      </details>
      <footer>
        <span id="ip-notice">检测时，IPLogs 会收到公网 IP，访问日志保留 30 天。方寸不保存结果。</span>
        <button className="ip-link" onClick={() => openInfo("privacy")}>隐私政策 <ExternalLink size={14} /></button>
      </footer>
    </section>
    {linkError && <p className="utility-error" role="alert">无法打开浏览器，请稍后重试。</p>}
  </ToolPage>;
}
