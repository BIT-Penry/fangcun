import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Cloud,
  Copy,
  ChevronDown,
  Radio,
  RotateCcw,
} from "lucide-react";
import { ToolPage } from "./ToolPage";
import {
  measureDownloadSpeed,
  measureNetworkLatency,
  measureUploadSpeed,
  type BandwidthResult,
  type LatencyResult,
} from "../../shared/networkSpeed";
import "./speedTest.css";

const steps = [
  { id: "latency", label: "网络延迟", icon: Radio },
  { id: "download", label: "下载速度", icon: ArrowDown },
  { id: "upload", label: "上传速度", icon: ArrowUp },
] as const;

type TestPhase = "idle" | typeof steps[number]["id"] | "complete" | "error";

function TestDial({ completed, running, failed }: { completed: number; running: boolean; failed: boolean }) {
  return (
    <svg className="speed-dial" viewBox="0 0 300 224" aria-hidden="true">
      {Array.from({ length: 49 }, (_, i) => (
        <line key={i} x1="150" x2="150" y1="28" y2={i % 4 === 0 ? 39 : 33}
          transform={`rotate(${i * 5 - 120} 150 144)`} />
      ))}
      {steps.map(({ id }, index) => (
        <g key={id} transform={`rotate(${index * 80 - 80} 150 144)`}>
          <path d="M 74 40 A 129 129 0 0 1 226 40"
            className={index < completed ? "done" : index === completed && failed ? "failed" : ""} />
          {index === completed && running && (
            <path d="M 74 40 A 129 129 0 0 1 226 40" pathLength="100" className="measuring" />
          )}
        </g>
      ))}
    </svg>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatMbps(result: BandwidthResult | null): string {
  if (!result) return "—";
  if (result.mbps >= 100) return result.mbps.toFixed(0);
  if (result.mbps >= 10) return result.mbps.toFixed(1);
  return result.mbps.toFixed(2);
}

function formatMBps(result: BandwidthResult | null): string {
  if (!result) return "";
  const value = result.mbps / 8;
  return `≈ ${value >= 10 ? value.toFixed(1) : value.toFixed(2)} MB/s`;
}

function formatSignedDelta(delta: number, unit: string): string {
  const sign = delta > 0 ? "+" : "";
  const formatted = Math.abs(delta) >= 10 ? delta.toFixed(0) : delta.toFixed(1);
  return `${sign}${formatted} ${unit}`;
}

type ScenarioGrade = "good" | "ok" | "warn";

function evaluateScenarios(
  latency: LatencyResult,
  download: BandwidthResult,
  upload: BandwidthResult,
): { name: string; status: string; grade: ScenarioGrade }[] {
  const ssh: { status: string; grade: ScenarioGrade } =
    latency.latencyMs < 50 && latency.jitterMs < 15
      ? { status: "流畅", grade: "good" }
      : latency.latencyMs < 120
        ? { status: "可用", grade: "ok" }
        : { status: "偏高", grade: "warn" };

  const aiStream: { status: string; grade: ScenarioGrade } =
    download.mbps >= 20 && latency.latencyMs < 80
      ? { status: "顺滑", grade: "good" }
      : download.mbps >= 5 && latency.latencyMs < 180
        ? { status: "稳定", grade: "ok" }
        : { status: "易波动", grade: "warn" };

  const datasetPull: { status: string; grade: ScenarioGrade } =
    download.mbps >= 100
      ? { status: "高速", grade: "good" }
      : download.mbps >= 30
        ? { status: "良好", grade: "ok" }
        : { status: "较慢", grade: "warn" };

  const meeting: { status: string; grade: ScenarioGrade } =
    upload.mbps >= 20 && download.mbps >= 30 && upload.loadedLatencyMs < 150
      ? { status: "高清稳定", grade: "good" }
      : upload.mbps >= 8 && download.mbps >= 15
        ? { status: "满足共享", grade: "ok" }
        : { status: "可能卡顿", grade: "warn" };

  return [
    { name: "SSH / 远程终端", ...ssh },
    { name: "流式 AI 接口", ...aiStream },
    { name: "模型与数据拉取", ...datasetPull },
    { name: "高清组会共享", ...meeting },
  ];
}

function formatMs(value: number | undefined): string {
  if (value === undefined) return "—";
  return value >= 100 ? value.toFixed(0) : value.toFixed(1);
}

function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.round(bytes / 1_000)} KB`;
}

function formatDuration(milliseconds: number): string {
  return `${(milliseconds / 1_000).toFixed(1)} 秒`;
}

function connectionSummary(
  latency: LatencyResult | null,
  download: BandwidthResult | null,
  upload: BandwidthResult | null,
): { label: string; detail: string } {
  if (!latency || !download || !upload) {
    return { label: "等待测量", detail: "" };
  }
  const loadedLatency = Math.max(download.loadedLatencyMs, upload.loadedLatencyMs);
  if (download.mbps >= 100 && latency.latencyMs < 40 && loadedLatency < 120) {
    return { label: "连接状态优秀", detail: "适合高清视频、云端协作和大文件传输。" };
  }
  if (download.mbps >= 30 && latency.latencyMs < 80 && loadedLatency < 250) {
    return { label: "连接状态良好", detail: "日常浏览、会议和高清视频都比较从容。" };
  }
  if (download.mbps >= 10 && loadedLatency < 500) {
    return { label: "满足日常使用", detail: "基础浏览与视频可用，繁重任务可能需要等待。" };
  }
  if (loadedLatency >= 500) {
    return { label: "负载下响应较慢", detail: "传输数据时延迟明显升高，视频会议或远程操作可能卡顿。" };
  }
  return { label: "网络速度偏慢", detail: "可尝试靠近路由器、暂停后台任务后重新测量。" };
}

export function SpeedTestPage() {
  const runId = useRef(0);
  const startedAt = useRef(0);
  const [phase, setPhase] = useState<TestPhase>("idle");
  const [latency, setLatency] = useState<LatencyResult | null>(null);
  const [download, setDownload] = useState<BandwidthResult | null>(null);
  const [upload, setUpload] = useState<BandwidthResult | null>(null);
  const [message, setMessage] = useState("");
  const [testedAt, setTestedAt] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [previousRun, setPreviousRun] = useState<{
    downloadMbps: number;
    uploadMbps: number;
    latencyMs: number;
  } | null>(null);

  useEffect(() => () => { runId.current += 1; }, []);

  const activeStep = steps.find((step) => step.id === phase);
  const running = !!activeStep;
  const completed = [latency, download, upload].filter(Boolean).length;
  const summary = connectionSummary(latency, download, upload);
  const transferredBytes = (download?.totalBytes ?? 0) + (upload?.totalBytes ?? 0);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setElapsedMs(performance.now() - startedAt.current), 100);
    return () => window.clearInterval(timer);
  }, [running]);

  const startTest = async () => {
    const currentRun = runId.current + 1;
    runId.current = currentRun;
    if (latency && download && upload) {
      setPreviousRun({
        downloadMbps: download.mbps,
        uploadMbps: upload.mbps,
        latencyMs: latency.latencyMs,
      });
    }
    setLatency(null);
    setDownload(null);
    setUpload(null);
    setTestedAt("");
    setElapsedMs(0);
    setCopyState("idle");
    setMessage("");
    setPhase("latency");
    startedAt.current = performance.now();
    try {
      const latencyResult = await measureNetworkLatency();
      if (runId.current !== currentRun) return;
      setLatency(latencyResult);
      setPhase("download");

      const downloadResult = await measureDownloadSpeed();
      if (runId.current !== currentRun) return;
      setDownload(downloadResult);
      setPhase("upload");

      const uploadResult = await measureUploadSpeed();
      if (runId.current !== currentRun) return;
      setUpload(uploadResult);
      setTestedAt(new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date()));
      setElapsedMs(performance.now() - startedAt.current);
      setPhase("complete");
    } catch (error) {
      if (runId.current !== currentRun) return;
      setMessage(errorMessage(error));
      setElapsedMs(performance.now() - startedAt.current);
      setPhase("error");
    }
  };

  const copyResult = async () => {
    if (!latency || !download || !upload) return;
    const text = [
      "方寸网速测量",
      `下载 ${formatMbps(download)} Mbps`,
      `上传 ${formatMbps(upload)} Mbps`,
      `延迟 ${formatMs(latency.latencyMs)} ms`,
      `抖动 ${formatMs(latency.jitterMs)} ms`,
      `下载负载延迟 ${formatMs(download.loadedLatencyMs)} ms`,
      `上传负载延迟 ${formatMs(upload.loadedLatencyMs)} ms`,
    ].join(" · ");
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("error");
    }
  };

  const readings = {
    latency: { value: formatMs(latency?.latencyMs), unit: "ms", note: latency && `抖动 ${formatMs(latency.jitterMs)} ms` },
    download: { value: formatMbps(download), unit: "Mbps", note: formatMBps(download) },
    upload: { value: formatMbps(upload), unit: "Mbps", note: formatMBps(upload) },
  };

  return (
    <ToolPage id="speed-test" actions={
      <div className="speed-provider" id="speed-data-notice">
        <Cloud aria-hidden="true" size={16} />
        <span>与 Cloudflare 收发数据 · 每次消耗流量约 80 MB · 不保存结果</span>
      </div>
    }>
      <div className="speed-console">
        <section className="speed-overview">
          <div className="speed-instrument">
            <TestDial completed={completed} running={running} failed={phase === "error"} />
            <h2 role="status">
              {activeStep ? `正在测量${activeStep.label}` : phase === "error" ? "连接测试中断" : summary.label}
            </h2>
            {running ? (
              <div className="speed-elapsed">第 {completed + 1} / 3 项 · 已用 {formatDuration(elapsedMs)}</div>
            ) : (
              <button type="button" className="button-primary" aria-describedby="speed-data-notice" onClick={() => void startTest()}>
                {phase !== "idle" && <RotateCcw aria-hidden="true" size={15} />}
                {phase === "idle" ? "开始测量" : "重新测量"}
              </button>
            )}
          </div>
          {phase === "error" && <p role="alert">{message}</p>}
          {phase !== "error" && <p>{summary.detail}</p>}
        </section>

        <section className="speed-readings" aria-label="测速结果">
          {steps.map(({ id, label, icon: Icon }, index) => {
            const { value, unit, note } = readings[id];
            return (
              <article key={id} aria-current={phase === id ? "step" : undefined}>
                <h3><Icon size={17} aria-hidden="true" />{label}</h3>
                <div><strong>{value}</strong> {unit}</div>
                <p>{note || (phase === id ? "测量中…" : phase === "error" && index === completed ? "测量中断" : null)}</p>
              </article>
            );
          })}
        </section>

        {latency && (
          <footer className="speed-footer">
            <details>
              <summary>测速详情 <ChevronDown size={15} aria-hidden="true" /></summary>
              <div className="speed-meta">
                {testedAt && <span>测量时间 {testedAt}</span>}
                {!running && <span>总耗时 {formatDuration(elapsedMs)}</span>}
                {transferredBytes > 0 && <span>采样数据 <b>{formatBytes(transferredBytes)}</b></span>}
              </div>
              <p>网络延迟 · {latency.samples} 次采样</p>
              {[download, upload].map((result, i) => result && (
                <p key={i}>{i === 0 ? "下载" : "上传"} · {result.samples} 轮采样 · 波动 {result.variationPercent.toFixed(1)}% · 负载延迟 {formatMs(result.loadedLatencyMs)} ms</p>
              ))}
              {previousRun && download && upload && (
                <p>较上次 · 延迟 {formatSignedDelta(latency.latencyMs - previousRun.latencyMs, "ms")} · 下载 {formatSignedDelta(download.mbps - previousRun.downloadMbps, "Mbps")} · 上传 {formatSignedDelta(upload.mbps - previousRun.uploadMbps, "Mbps")}</p>
              )}
              {download && upload && (
                <section className="speed-scenarios" aria-label="科研与协作场景评估">
                  {evaluateScenarios(latency, download, upload).map((item) => (
                    <div key={item.name}>{item.name}<strong className={item.grade}>{item.status}</strong></div>
                  ))}
                </section>
              )}
            </details>
            {phase === "complete" && (
              <button type="button" className="button-secondary" onClick={() => void copyResult()}>
                {copyState === "copied" ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
                {copyState === "copied" ? "已复制" : copyState === "error" ? "复制失败" : "复制结果"}
              </button>
            )}
          </footer>
        )}
      </div>
    </ToolPage>
  );
}
