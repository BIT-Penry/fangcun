import { RemoteImage } from "../../shared/RemoteImage";
import { confirmAction } from "../../shared/confirmAction";
import { allowDraftNavigation, hasDraft } from "../../app/useDraftGuard";
import { shortcut } from "../../shared/shortcut";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent } from "react";
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Copy,
  ImagePlus,
  RotateCcw,
  Sigma,
  Upload,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Link, useNavigate } from "react-router-dom";
import { readDroppedImage, useDesktopImageDrop } from "../tools/desktopImageDrop";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";
import {
  getAiServiceConfig,
  recognizeFormula,
  type AiServiceConfig,
} from "../../shared/aiService";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_OPTIMIZE_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 3_200;
const RECENT_FORMULAS_KEY = "fangcun:formula:recent";
const MAX_RECENT_FORMULAS = 5;
const SUPPORTED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/bmp",
]);

type CopyFormat = "raw" | "inline" | "block" | "equation";

function readRecentFormulas(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_FORMULAS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, MAX_RECENT_FORMULAS);
  } catch {
    return [];
  }
}

function writeRecentFormulas(items: string[]) {
  try {
    if (items.length === 0) window.localStorage.removeItem(RECENT_FORMULAS_KEY);
    else window.localStorage.setItem(RECENT_FORMULAS_KEY, JSON.stringify(items.slice(0, MAX_RECENT_FORMULAS)));
    return true;
  } catch {
    return false;
  }
}

function formatLatexForCopy(latex: string, format: CopyFormat): string {
  const trimmed = latex.trim();
  if (format === "inline") return `$${trimmed}$`;
  if (format === "block") return `$$\n${trimmed}\n$$`;
  if (format === "equation") return `\\begin{equation}\n${trimmed}\n\\end{equation}`;
  return latex;
}

type PreparedFormulaImage = {
  dataUrl: string;
  originalBytes: number;
  outputBytes: number;
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("无法读取图片，请重新选择"));
    reader.onerror = () => reject(new Error("无法读取图片，请重新选择"));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法解析图片"));
    image.src = dataUrl;
  });
}

function dataUrlBytes(dataUrl: string): number {
  const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
}

function formatImageBytes(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function validateImage(file: Pick<File, "type" | "size">) {
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    throw new Error("仅支持 PNG、JPG、WEBP 或 BMP 图片");
  }
  if (!file.size) throw new Error("图片为空，请重新选择");
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("图片过大，请选择 8 MB 以内的公式截图");
  }
}

async function readFormulaImage(file: File): Promise<PreparedFormulaImage> {
  validateImage(file);
  const original = await readFileAsDataUrl(file);
  if (file.size <= IMAGE_OPTIMIZE_THRESHOLD_BYTES) {
    return { dataUrl: original, originalBytes: file.size, outputBytes: file.size };
  }

  try {
    const image = await loadImage(original);
    const largestDimension = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / largestDimension);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return { dataUrl: original, originalBytes: file.size, outputBytes: file.size };

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const optimized = canvas.toDataURL("image/webp", 0.9);
    const outputBytes = dataUrlBytes(optimized);
    if (scale === 1 && outputBytes >= file.size) {
      return { dataUrl: original, originalBytes: file.size, outputBytes: file.size };
    }
    return { dataUrl: optimized, originalBytes: file.size, outputBytes };
  } catch {
    return { dataUrl: original, originalBytes: file.size, outputBytes: file.size };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function FormulaPage() {
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const requestVersion = useRef(0);
  const edits = useRef(0);
  const copyVersion = useRef(0);
  const copyTimer = useRef<number | undefined>(undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  const output = useRef<HTMLElement>(null);
  const history = useRef<HTMLElement>(null);
  const [config, setConfig] = useState<AiServiceConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [imageName, setImageName] = useState("");
  const [imagePreparation, setImagePreparation] = useState("已准备识别");
  const [result, setResult] = useState<{ original: string; value: string; copied: string | null } | null>(null);
  const latex = result?.value ?? null;
  const dirty = result && result.value !== result.original && result.value !== result.copied;
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "recognizing" | "success" | "error">("idle");
  const [message, setMessage] = useState("");
  const [copiedFormat, setCopiedFormat] = useState<CopyFormat | false>(false);
  const [copyError, setCopyError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [recentFormulas, setRecentFormulas] = useState<string[]>(() => readRecentFormulas());

  const clearCopyFeedback = useCallback(() => {
    copyVersion.current++;
    window.clearTimeout(copyTimer.current);
    setCopiedFormat(false);
    setCopyError("");
  }, []);

  const replaceResult = useCallback((value: string | null) => {
    edits.current++;
    clearCopyFeedback();
    setResult(value === null ? null : { original: value, value, copied: null });
  }, [clearCopyFeedback]);

  // Desktop drops and native confirmation dialogs can finish after a later edit.
  const beforeReplace = useCallback((action: string, revision = edits.current) => {
    if (revision !== edits.current) return Promise.resolve(false);
    if (field.current?.dataset.unsaved !== "true") return;
    const version = requestVersion.current;
    return confirmAction(`校对内容尚未复制。${action}会替换当前内容，确定继续？`)
      .then(accepted => accepted && revision === edits.current && version === requestVersion.current);
  }, []);

  const guardLink = (to: string) => async (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || !hasDraft()) return;
    event.preventDefault();
    if (await allowDraftNavigation()) navigate(to);
  };

  useEffect(() => {
    void getAiServiceConfig()
      .then(setConfig)
      .catch((error) => {
        setStatus("error");
        setMessage(errorMessage(error));
      })
      .finally(() => setConfigLoading(false));
  }, []);

  const selectImage = useCallback(async (input: File | string) => {
    const version = ++requestVersion.current;
    const revision = edits.current;
    setStatus("loading");
    setMessage("正在读取图片…");
    try {
      const file = typeof input === "string" ? await readDroppedImage(input, validateImage) : input;
      if (version !== requestVersion.current) return;
      const prepared = await readFormulaImage(file);
      if (version !== requestVersion.current) return;
      const decision = beforeReplace("更换图片", revision);
      if (decision && !await decision) {
        if (version === requestVersion.current) {
          setStatus("idle");
          setMessage("");
        }
        return;
      }
      setImageDataUrl(prepared.dataUrl);
      setImageName(file.name || "粘贴的公式截图");
      setImagePreparation(prepared.outputBytes < prepared.originalBytes * 0.9
        ? `已优化 ${formatImageBytes(prepared.originalBytes)} → ${formatImageBytes(prepared.outputBytes)}`
        : "已准备识别");
      replaceResult(null);
      setStatus("idle");
      setMessage("");
    } catch (error) {
      if (version !== requestVersion.current) return;
      setStatus("error");
      setMessage(errorMessage(error));
    }
  }, [beforeReplace, replaceResult]);

  useDesktopImageDrop(selectImage, setDragging);

  useEffect(() => {
    if ((status === "success" || status === "error") && window.matchMedia("(max-width: 960px)").matches) {
      output.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [status]);

  useEffect(() => {
    if (historyError) history.current?.scrollIntoView?.({ block: "nearest" });
  }, [historyError]);

  useEffect(() => {
    const pasteImage = (event: ClipboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      const item = Array.from(event.clipboardData?.items ?? [])
        .find((candidate) => candidate.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (!file) return;
      event.preventDefault();
      void selectImage(file);
    };
    window.addEventListener("paste", pasteImage);
    return () => {
      requestVersion.current++;
      copyVersion.current++;
      window.clearTimeout(copyTimer.current);
      window.removeEventListener("paste", pasteImage);
    };
  }, [selectImage]);

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void selectImage(file);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = Array.from(event.dataTransfer.files)
      .find((candidate) => candidate.type.startsWith("image/"));
    if (file) void selectImage(file);
    else {
      setStatus("error");
      setMessage("请拖入公式截图，而不是其他文件");
    }
  };

  const reset = async () => {
    const decision = beforeReplace("重新选择图片");
    if (decision && !await decision) return;
    requestVersion.current++;
    setImageDataUrl("");
    setImageName("");
    setImagePreparation("已准备识别");
    replaceResult(null);
    setStatus("idle");
    setMessage("");
  };

  const recordRecentFormula = (value: string) => {
    const clean = value.trim();
    if (!clean) return;
    const next = [clean, ...recentFormulas.filter((item) => item !== clean)].slice(0, MAX_RECENT_FORMULAS);
    setRecentFormulas(next);
    setHistoryError(writeRecentFormulas(next) ? "" : "未能保存最近记录，请在离开前复制公式。");
  };

  const clearHistory = async () => {
    const version = requestVersion.current;
    if (!await confirmAction("清空本机最近识别的公式？当前编辑内容会保留。") || version !== requestVersion.current) return;
    if (!writeRecentFormulas([])) {
      setHistoryError("未能清空最近记录，请稍后重试。");
      return;
    }
    setHistoryError("");
    setRecentFormulas([]);
  };

  const openRecent = async (item: string) => {
    const decision = beforeReplace("载入历史公式");
    if (decision && !await decision) return;
    requestVersion.current++;
    replaceResult(item);
    setStatus("idle");
    setMessage("已载入最近识别的 LaTeX，可直接编辑或复制");
  };

  const recognize = async () => {
    if (!imageDataUrl || !config?.configured || status === "loading" || status === "recognizing") return;
    const decision = beforeReplace("重新识别");
    if (decision && !await decision) return;
    const version = ++requestVersion.current;
    const revision = edits.current;
    const startedAt = performance.now();
    setStatus("recognizing");
    setMessage("正在识别公式…");
    try {
      const recognized = await recognizeFormula(imageDataUrl);
      if (version !== requestVersion.current) return;
      if (revision !== edits.current) {
        setStatus("idle");
        setMessage("识别期间有新修改，已保留当前校对内容。");
        return;
      }
      replaceResult(recognized.latex);
      recordRecentFormula(recognized.latex);
      setStatus("success");
      const seconds = Math.max(0.1, (performance.now() - startedAt) / 1_000).toFixed(1);
      setMessage(`识别完成 · ${seconds} 秒，可继续校正或复制 LaTeX`);
    } catch (error) {
      if (version !== requestVersion.current) return;
      setStatus("error");
      setMessage(errorMessage(error));
    }
  };

  const copyLatex = async (format: CopyFormat = "raw") => {
    if (!latex?.trim()) return;
    clearCopyFeedback();
    const version = copyVersion.current;
    try {
      await navigator.clipboard.writeText(formatLatexForCopy(latex, format));
      if (version !== copyVersion.current) return;
      setResult(current => current && { ...current, copied: latex });
      setCopiedFormat(format);
      copyTimer.current = window.setTimeout(() => setCopiedFormat(false), 1_600);
    } catch {
      if (version === copyVersion.current) setCopyError("复制失败，请手动选择 LaTeX 内容");
    }
  };

  const modelReady = Boolean(config?.configured);
  const correction = result && result.value !== result.original;
  const feedback = copyError || (correction && !dirty && status === "idle" ? "校对内容已复制，最近记录仅保留识别结果。" :
    message || (dirty ? "校对内容尚未复制，最近记录仅保留识别结果。" : ""));

  return (
    <section className="formula-page">
      <header className="formula-page-header">
        <div>
          <Link className="utility-return" to="/tools" onClick={guardLink("/tools")}><ArrowLeft aria-hidden="true" size={15} />返回工具箱</Link>
          <div className="utility-heading">
            <img width={50} height={50} src="/tool-art/formula.svg" alt="" />
            <h1>公式识别</h1>
          </div>
        </div>
        <div className="formula-provider">
          {configLoading && <span>正在检查 AI 服务…</span>}
          {!configLoading && modelReady && <><span>{config?.displayName} · {config?.model}</span><Link to="/settings#ai" onClick={guardLink("/settings#ai")}>更换模型</Link></>}
          {!configLoading && !modelReady && <>
            <span>尚未配置 AI 服务</span>
            <Link to="/settings#ai" onClick={guardLink("/settings#ai")}>配置模型</Link>
          </>}
        </div>
      </header>

      <div className="formula-workspace">
        <section className="formula-panel formula-input-panel">
          <header className="formula-panel-heading">
            <div className="formula-heading-icon"><ImagePlus aria-hidden="true" size={18} /></div>
            <h2>公式截图</h2>
          </header>

          <div
            className={`formula-dropzone${dragging ? " dragging" : ""}${imageDataUrl ? " has-image" : ""}`}
            onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={onDrop}
          >
            {imageDataUrl ? <>
              <img src={imageDataUrl} alt="待识别的公式截图" />
              <div className="formula-image-meta"><span>{imageName}</span><span>{imagePreparation}</span></div>
            </> : <div className="formula-dropzone-empty">
              <span className="formula-paste-icon"><ClipboardPaste aria-hidden="true" size={24} /></span>
              <strong>拖入截图，或按 <kbd>{shortcut("V")}</kbd> 粘贴</strong>
              <span>支持 PNG · JPG · WEBP · BMP · 最大 8 MB</span>
            </div>}
          </div>

          <input
            ref={fileInput}
            className="sr-only"
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.bmp,image/png,image/jpeg,image/webp,image/bmp"
            aria-label="选择公式图片"
            onChange={onFileChange}
          />
          <div className="formula-input-actions">
            <button type="button" className="button-secondary" onClick={() => fileInput.current?.click()}>
              <Upload aria-hidden="true" size={16} />选择图片
            </button>
            {imageDataUrl && <button type="button" className="button-secondary" onClick={reset} disabled={status === "recognizing"}>
              <RotateCcw aria-hidden="true" size={15} />重新选择
            </button>}
            <button type="button" className="button-primary formula-recognize-button"
              aria-describedby="formula-privacy"
              disabled={!imageDataUrl || !modelReady || status === "loading" || status === "recognizing"}
              onClick={() => void recognize()}>
              <Sigma aria-hidden="true" size={17} />{status === "recognizing" ? "识别中…" : "识别公式"}
            </button>
          </div>
          <p id="formula-privacy" className="formula-privacy-note">
            识别时，图片会发给{modelReady ? config?.displayName : "已配置的 AI 服务"}，所选模型需支持图片输入。
            本机仅存最近 5 条 LaTeX，不存截图。
          </p>
        </section>

        <section ref={output} className="formula-panel formula-output-panel">
          <header className="formula-panel-heading formula-output-heading">
            <div className="formula-heading-icon"><Sigma aria-hidden="true" size={18} /></div>
            <h2>LaTeX</h2>
            {latex !== null && <button type="button" className="button-secondary" disabled={!latex.trim()} onClick={() => void copyLatex("raw")}>
              {copiedFormat === "raw" ? <Check aria-hidden="true" size={15} /> : <Copy aria-hidden="true" size={15} />}
              {copiedFormat === "raw" ? "已复制" : "复制 LaTeX"}
            </button>}
          </header>

          {latex !== null ? <div className="formula-result">
            <div className="formula-render-preview" aria-label="公式渲染预览">
              <span className="formula-preview-tag" aria-hidden="true">KaTeX 预览</span>
              <ReactMarkdown skipHtml remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, { trust: false }]]} components={{ img: RemoteImage }}>
                {`$$\n${latex}\n$$`}
              </ReactMarkdown>
            </div>
            <div className="formula-editor-bar">
              <label className="formula-editor-label" htmlFor="formula-latex">LaTeX 源码</label>
              <div className="formula-format-pills" aria-label="按格式复制">
                <button type="button" disabled={!latex.trim()} className={copiedFormat === "inline" ? "formula-format-pill active" : "formula-format-pill"} onClick={() => void copyLatex("inline")}>
                  {copiedFormat === "inline" ? "已复制 $...$" : "复制 $...$"}
                </button>
                <button type="button" disabled={!latex.trim()} className={copiedFormat === "block" ? "formula-format-pill active" : "formula-format-pill"} onClick={() => void copyLatex("block")}>
                  {copiedFormat === "block" ? "已复制 $$...$$" : "复制 $$...$$"}
                </button>
                <button type="button" disabled={!latex.trim()} className={copiedFormat === "equation" ? "formula-format-pill active" : "formula-format-pill"} onClick={() => void copyLatex("equation")}>
                  {copiedFormat === "equation" ? "已复制 equation" : "复制 equation"}
                </button>
              </div>
            </div>
            <textarea ref={field} id="formula-latex" className="formula-code-editor" value={latex}
              data-unsaved={dirty || undefined} spellCheck={false}
              onCompositionStart={() => { edits.current++; clearCopyFeedback(); }}
              onChange={(event) => {
                const value = event.target.value;
                edits.current++;
                clearCopyFeedback();
                setResult(current => current && { ...current, value });
                if (status !== "recognizing" && status !== "loading") {
                  setMessage("");
                  setStatus("idle");
                }
              }} />
          </div> : <div className="formula-output-empty">
            <span className="formula-empty-badge" aria-hidden="true"><Sigma size={24} /></span>
            <strong>公式预览</strong>
          </div>}

          {feedback && <p role={copyError || status === "error" ? "alert" : "status"}
            className={`formula-status ${copyError ? "error" : status}`}>{feedback}</p>}
        </section>
      </div>

      {recentFormulas.length > 0 && (
        <aside ref={history} className="formula-recent-strip" aria-label="最近识别的公式">
          <header>
            <span>最近识别</span>
            <button type="button" className="formula-recent-clear" disabled={status === "recognizing"} onClick={() => void clearHistory()}>清空记录</button>
          </header>
          {historyError && <p role="alert" className="formula-status error">{historyError}</p>}
          <div className="formula-recent-list">
            {recentFormulas.map((item) => (
              <button
                key={item}
                type="button"
                className="formula-recent-chip"
                title={item}
                onClick={() => void openRecent(item)}
              >
                <code>{item}</code>
              </button>
            ))}
          </div>
        </aside>
      )}
    </section>
  );
}
