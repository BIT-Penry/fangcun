import { isWindows } from "../../shared/platform";
import { confirmAction } from "../../shared/confirmAction";
import { shortcut } from "../../shared/shortcut";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Check, Clipboard, Copy, Download, ImagePlus, Link2, Link2Off, QrCode, RotateCcw, ScanText, Upload, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { readDroppedImage, useDesktopImageDrop } from "./desktopImageDrop";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { ToolPage } from "./ToolPage";
import { unwrapPdfText } from "../translation/translationText";
import "./imageTools.css";

const INPUT_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const MAX_QR_BYTES = 2048;
const MAX_EDGE = 8192;
const MAX_PIXELS = 16_000_000;

type Picture = { id: number; file: File; image: HTMLImageElement };
type Format = "jpeg" | "png";

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function dataUrl(blob: Blob): Promise<string> {
  // The desktop app's image policy accepts data URLs, but not blob URLs.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法读取图片，请重新选择"));
    reader.readAsDataURL(blob);
  });
}

function validateImage({ type, size }: Pick<File, "type" | "size">) {
  if (!INPUT_TYPES.includes(type)) throw new Error("仅支持 PNG、JPEG 或 WebP 图片");
  if (!size) throw new Error("图片为空，请重新选择");
  if (size > MAX_INPUT_BYTES) throw new Error("请选择不超过 16 MB 的图片");
}

type PictureGuard = (action: "移除图片" | "更换图片") => Promise<boolean> | undefined;

export function usePicture(active = true, beforeChange?: PictureGuard) {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const version = useRef(0);

  const cancelChange = () => {
    version.current++;
    setLoading(false);
  };

  const clear = async () => {
    cancelChange();
    const id = version.current;
    const decision = beforeChange?.("移除图片");
    if (decision && (!await decision || id !== version.current)) return;
    setPicture(null);
    setError("");
  };

  const select = useCallback(async (input: File | string) => {
    const id = ++version.current;
    setError("");
    setLoading(true);
    try {
      const file = typeof input === "string" ? await readDroppedImage(input, validateImage) : input;
      validateImage(file);
      const image = new Image();
      image.src = await dataUrl(file);
      await image.decode().catch(() => { throw new Error("无法解析图片，请重新选择"); });
      if (image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error("图片超过 4000 万像素，请先缩小");
      // Ask only for a valid replacement. Edits during decoding or the dialog invalidate this load.
      if (id !== version.current) return;
      const decision = beforeChange?.("更换图片");
      if (decision && !await decision) return;
      if (id === version.current) setPicture({ id, file, image });
    } catch (reason) {
      if (id === version.current) setError(reason instanceof Error ? reason.message : "无法读取图片，请使用选择图片按钮");
    } finally {
      if (id === version.current) setLoading(false);
    }
  }, [beforeChange]);

  useEffect(() => {
    if (!active) {
      setLoading(false);
      setDragging(false);
      return;
    }
    const paste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      const file = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      event.preventDefault();
      void select(file);
    };
    window.addEventListener("paste", paste);
    return () => {
      version.current++;
      window.removeEventListener("paste", paste);
    };
  }, [select, active]);
  useDesktopImageDrop(select, setDragging, active);
  return { picture, loading, error, select, clear, cancelChange, dragging, setDragging };
}

type Source = ReturnType<typeof usePicture>;

export function ImageWell({ source, preview, kind }: { source: Source; preview?: string; kind: "image" | "ocr" | "qr" }) {
  const input = useRef<HTMLInputElement>(null);
  const { picture, loading, error, select, clear, dragging, setDragging } = source;
  const Icon = kind === "qr" ? QrCode : kind === "ocr" ? ScanText : ImagePlus;
  return (
    <section className="picture-source">
      <input hidden ref={input} type="file" aria-label="选择图片文件" accept={INPUT_TYPES.join(",")} onChange={event => {
        if (event.target.files?.[0]) void select(event.target.files[0]);
        event.target.value = "";
      }} />
      <header>
        <h2>{preview ? "输出预览" : kind === "image" ? "图片预览" : "原图"}</h2>
        {picture && <button className="picture-link" onClick={clear}><X size={14} />移除</button>}
      </header>
      <button type="button" className={`picture-drop ${kind}${dragging ? " dragging" : ""}`}
        onClick={() => input.current?.click()} aria-label={picture ? "更换图片" : "选择图片"}
        onDragOver={event => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          if (event.dataTransfer.files[0]) void select(event.dataTransfer.files[0]);
        }}>
        {picture ? <img src={preview || picture.image.src} alt={preview ? "处理后图片" : "原图预览"} /> : <>
          <span className="picture-sheet"><Icon size={36} strokeWidth={1.5} /></span>
          <strong>{dragging ? "松开以载入图片" : `拖入图片，或按 ${shortcut("V")} 粘贴`}</strong>
          <small>PNG · JPEG · WebP　最多 16 MB</small>
          <span className="button-secondary"><Upload size={15} />选择图片</span>
        </>}
      </button>
      {loading ? <p role="status">正在读取图片…</p> : picture ? <div className="picture-file">
        <span title={picture.file.name}>{picture.file.name}</span>
        <small>{kind === "image" && "原图 "}{picture.image.naturalWidth} × {picture.image.naturalHeight} · {sizeLabel(picture.file.size)}</small>
        <button className="picture-link" onClick={() => input.current?.click()}>更换</button>
      </div> : kind === "image" && <p>动图仅保留一帧。</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function pngBlob(url: string) {
  const bytes = Uint8Array.from(atob(url.split(",")[1]), char => char.charCodeAt(0));
  return new Blob([bytes], { type: "image/png" });
}

function ExportButton({ data, name, format = "png", onSaved }: {
  data: Blob | string | undefined; name: string; format?: Format; onSaved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const saveImage = async () => {
    if (!data || busy) return;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const ext = format === "jpeg" ? "jpg" : "png";
      const target = await save({
        defaultPath: `${name}.${ext}`,
        filters: [{ name: format.toUpperCase(), extensions: format === "jpeg" ? ["jpg", "jpeg"] : ["png"] }],
      });
      if (!target) return;
      const file = typeof data === "string" ? pngBlob(data) : data;
      await writeFile(target, new Uint8Array(await file.arrayBuffer()), { createNew: true });
      setSaved(true);
      onSaved?.();
    } catch {
      setError("无法保存，请使用新文件名并检查目录权限。");
    } finally {
      setBusy(false);
    }
  };
  return <>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="button-primary" disabled={!data || busy} onClick={() => void saveImage()}>
      {saved ? <Check size={15} /> : <Download size={15} />}{busy ? "保存中…" : saved ? "已保存，可再次另存" : "另存为 " + format.toUpperCase()}
    </button>
  </>;
}

function CopyButton({ text, png, onCopied }: { text?: string; png?: string; onCopied?: () => void }) {
  const [notice, setNotice] = useState("");
  const revision = useRef(0);
  useEffect(() => { revision.current++; setNotice(""); }, [text, png]);
  const copy = async () => {
    const current = revision.current;
    try {
      if (png) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob(png) })]);
      } else await navigator.clipboard.writeText(text ?? "");
      if (revision.current !== current) return;
      setNotice("已复制");
      onCopied?.();
    } catch {
      if (revision.current === current) setNotice(png ? "复制失败，请另存图片" : "复制失败，请手动复制");
    }
  };
  return <>
    {notice.startsWith("复制失败") && <p role="alert">{notice}</p>}
    <button className="button-secondary" disabled={!text && !png} onClick={() => void copy()}>
      {notice === "已复制" ? <><Check size={15} />已复制</> : <><Copy size={15} />{png !== undefined ? "复制图片" : "复制文字"}</>}
    </button>
  </>;
}

function discardCorrections(action: string) {
  return confirmAction(`校对内容尚未复制。${action}会清空当前修改，确定继续？`);
}

function Recognition({ picture, qr, field, onEdit }: {
  picture: Picture | null; qr: boolean; field: RefObject<HTMLTextAreaElement | null>; onEdit: () => void;
}) {
  const [text, setText] = useState("");
  const [original, setOriginal] = useState("");
  const [copied, setCopied] = useState("");
  const dirty = Boolean(!qr && text && text !== original && text !== copied);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(Boolean(picture));
  const [superseded, setSuperseded] = useState(false);
  const [retry, setRetry] = useState<{ revision: number } | null>(null);
  const edits = useRef(0);
  const retryRecognition = async () => {
    const revision = edits.current;
    if (dirty && !await discardCorrections("重新识别")) return;
    if (revision === edits.current) setRetry({ revision });
  };
  useEffect(() => {
    if (!picture) return;
    let active = true;
    setError("");
    setSuperseded(false);
    setBusy(true);
    const request = qr && isWindows()
      ? import("./windowsQr").then(({ readQr }) => readQr(picture.image))
      : picture.file.arrayBuffer().then(buffer => invoke<string>(qr ? "read_qr_code" : "recognize_text", new Uint8Array(buffer)));
    void request
      .then(result => {
        if (!active) return;
        if (edits.current !== (retry?.revision ?? 0)) {
          setSuperseded(true);
          return;
        }
        setOriginal(result);
        setCopied("");
        setText(result);
      })
      .catch(reason => { if (active) setError(typeof reason === "string" ? reason : "识别失败，请换一张清晰的图片重试。"); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [picture, qr, retry]);

  return (
    <section className={picture ? "picture-reader" : "picture-reader ink-empty"} aria-busy={busy}>
      <header><h2>识别结果</h2>{text && <small>{text.length} 字</small>}</header>
      <textarea ref={field} aria-label="识别结果" value={text} readOnly={(busy && !retry) || !picture || qr}
        data-unsaved={dirty || undefined} spellCheck={false}
        onChange={event => {
          edits.current++;
          onEdit();
          setText(event.target.value);
        }} placeholder={busy ? "正在本机识别…" : qr ? "二维码内容" : "可编辑识别出的文字"} />
      {error && <p role="alert">{error}</p>}
      <footer>
        <small aria-live="polite">{qr ? "链接不会自动打开" : busy && retry ? "正在重新识别…"
          : superseded && dirty ? "已保留新修改，请先复制" : dirty ? "校对内容尚未复制" : text && "请核对识别结果"}</small>
        {(error || superseded) && <button className="picture-link" disabled={busy} onClick={() => void retryRecognition()}><RotateCcw size={14} />重试</button>}
        <CopyButton text={text} onCopied={() => setCopied(text)} />
      </footer>
    </section>
  );
}

function Reader({ qr = false }: { qr?: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const beforeChange = useCallback<PictureGuard>(action =>
    field.current?.dataset.unsaved === "true" ? discardCorrections(action) : undefined, []);
  const source = usePicture(true, qr ? undefined : beforeChange);
  return (
    <div className="picture-desk">
      <ImageWell source={source} kind={qr ? "qr" : "ocr"} />
      <Recognition key={source.picture?.id} qr={qr} picture={source.picture} field={field} onEdit={source.cancelChange} />
    </div>
  );
}

// PowerToys only receives a path selected in the native picker. Pasting a
// picture or focusing the editor must never start an external application.
function WindowsTextReview() {
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const compositionTimer = useRef<number | undefined>(undefined);
  const waitingForInput = useRef("");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState("");
  const [original, setOriginal] = useState("");
  const [notice, setNotice] = useState("");
  const [reading, setReading] = useState<"reading" | "pending" | null>(null);
  const [readError, setReadError] = useState("");

  const appendResult = (passage: string) => {
    const editor = field.current;
    if (!editor) return;
    // Edit only the suffix. Replacing a controlled textarea's entire value
    // would move the user's caret to the end, even if they are editing line 1.
    const { value, selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = editor;
    const separator = value && !value.endsWith("\n") ? "\n" : "";
    editor.setRangeText(separator + passage, value.length, value.length, "preserve");
    editor.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    editor.scrollTop = scrollTop;
    editor.scrollLeft = scrollLeft;
    setText(editor.value);
    setOriginal("");
    setNotice("识别完成，文字已追加到末尾");
  };

  const startComposition = () => {
    window.clearTimeout(compositionTimer.current);
    composing.current = true;
  };

  const finishComposition = () => {
    if (!reading) { composing.current = false; return; }
    // A result can arrive between compositionend and the final input event.
    // Starting another composition cancels this pending commit.
    compositionTimer.current = window.setTimeout(() => {
      composing.current = false;
      if (!field.current || !waitingForInput.current) return;
      appendResult(waitingForInput.current);
      waitingForInput.current = "";
      setReading(null);
    }, 0);
  };

  const pickImage = async () => {
    if (reading) return;
    setReading("reading");
    setReadError("");
    setNotice("");
    try {
      const result = await invoke<string | null>("pick_powertoys_ocr");
      if (result === null) return;
      const passage = result.replace(/\r\n?/g, "\n").trimEnd();
      if (!passage) {
        setReadError("未识别到文字，请换一张更清晰的图片，或直接粘贴文字。");
        return;
      }
      if (composing.current) {
        waitingForInput.current = passage;
        setReading("pending");
      } else {
        appendResult(passage);
      }
    } catch (error) {
      setReadError(typeof error === "string" && error ? error : "无法识别图片，请重试或直接粘贴文字。");
    } finally {
      if (!waitingForInput.current) setReading(null);
    }
  };

  const toggleLines = () => {
    setNotice("");
    if (original) {
      setText(original);
      setOriginal("");
      return;
    }
    const merged = unwrapPdfText(text);
    if (merged === text) { setNotice("没有可合并的断行"); return; }
    setOriginal(text);
    setText(merged);
  };

  return <ToolPage id="ocr" note="Windows 版未内置 OCR，可粘贴文字或用 PowerToys 识别图片。">
    <div className="picture-desk windows-text-review">
      <section className="picture-reader" onPaste={event => {
        if (event.defaultPrevented) return;
        const pasted = event.clipboardData.getData("text/plain");
        // Leave cursor and selection handling to the native textarea.
        if (pasted && event.target === field.current) return;
        event.preventDefault();
        if (!pasted) {
          setNotice("请先在截图工具中复制文字，再粘贴到这里。");
          return;
        }
        // After using help or the toolbar, paste adds a new passage without replacing the draft.
        setText(text + (text && !text.endsWith("\n") ? "\n" : "") + pasted.replace(/\r\n?/g, "\n"));
        setOriginal("");
        setNotice("");
        field.current?.focus();
      }}>
        <div className="windows-local-ocr">
          <div>
            <h2>从图片提取文字</h2>
            <p id="windows-ocr-scope">所选图片由本机 PowerToys 识别，文字追加到末尾。诊断信息由 PowerToys 管理。</p>
            <small>需安装 PowerToys 0.102 或更高版本 · PNG、JPEG · 最大 16 MB</small>
          </div>
          <button type="button" className="button-secondary" aria-describedby="windows-ocr-scope"
            disabled={!!reading} onClick={() => void pickImage()}>
            <ImagePlus size={16} aria-hidden="true" />{reading === "pending" ? "等待输入完成…" : reading ? "等待识别…" : "选择图片识别"}
          </button>
          {readError && <p role="alert">{readError}</p>}
        </div>
        <div className="windows-text-guide">
          <h2>用 Windows 11 截图工具取字</h2>
          <p>新版可按 <kbd>Win + Shift + T</kbd> 框选并复制所需文字，回到方寸按 <kbd>Ctrl + V</kbd> 粘贴。</p>
          <details>
            <summary>快捷键无效或无法识别？</summary>
            <p>按 <kbd>Win + Shift + S</kbd>，在工具栏选择「文本提取器」。也可截图后点「文本操作」→「复制所有文本」。</p>
            <p>Windows 10 可用其他工具取字。识别语言不全时，请检查系统语言和 OCR 组件。</p>
          </details>
        </div>
        <textarea ref={field} autoFocus aria-label="校对文字" spellCheck={false} value={text}
          data-unsaved={Boolean(text && text !== copied) || undefined}
          placeholder="在这里粘贴文字，核对错字和换行"
          onCompositionStart={startComposition}
          onCompositionEnd={finishComposition}
          onChange={event => { setText(event.target.value); setOriginal(""); setNotice(""); }} />
        <footer>
          {reading === "pending" ? <small role="status">输入完成后会追加识别结果</small> :
            notice ? <small role="status">{notice}</small> :
            <small>{text ? `${text.length} 字 · 离开后清空` : "仅在本机处理，离开后清空"}</small>}
          <button type="button" className="picture-link" disabled={!original && !text.includes("\n")} onClick={toggleLines}>
            {original ? "恢复断行" : "合并断行"}
          </button>
          <CopyButton text={text} onCopied={() => setCopied(text)} />
        </footer>
      </section>
    </div>
  </ToolPage>;
}

export function OcrPage() {
  if (isWindows()) return <WindowsTextReview />;
  return <ToolPage id="ocr" note="中英文 · 本机识别 · macOS 11 及以上"><Reader /></ToolPage>;
}

function Generator({ text, change, dirty, onExport }: {
  text: string; change: (value: string) => void; dirty: boolean; onExport: () => void;
}) {
  const [code, setCode] = useState<{ text: string; url: string }>();
  const url = code?.text === text ? code.url : "";
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const [pasteError, setPasteError] = useState(false);
  const length = new TextEncoder().encode(text).length;
  const tooLong = length > MAX_QR_BYTES;
  useEffect(() => {
    setCode(undefined);
    setError("");
    if (!text.trim() || tooLong) return;
    let active = true;
    const timeout = setTimeout(() => {
      const request = isWindows()
        ? import("./windowsQr").then(({ generateQr }) => generateQr(text))
        : invoke<string>("generate_qr_code", { text });
      void request
        .then(value => { if (active) setCode({ text, url: value }); })
        .catch(reason => { if (active) setError(typeof reason === "string" ? reason : "无法生成二维码，请检查输入内容。"); });
    }, 200);
    return () => { active = false; clearTimeout(timeout); };
  }, [text, tooLong]);

  return (
    <div className="picture-desk">
      <section className="picture-reader">
        <header>
          <h2>文字或链接</h2>
          {text ? <button className="picture-link" onClick={async () => {
            const current = field.current?.value;
            if (dirty && !await confirmAction("二维码尚未复制或保存，确定清空内容？")) return;
            if (field.current?.value === current) change("");
          }}><X size={14} />清空</button> :
            <button className="picture-link" onClick={async () => {
              try {
                const value = await navigator.clipboard.readText();
                if (field.current?.value === "") { change(value); setPasteError(false); }
              } catch { if (field.current?.value === "") setPasteError(true); }
            }}><Clipboard size={14} />粘贴</button>}
        </header>
        {pasteError && <p role="alert">无法访问剪贴板，请按 {shortcut("V")} 粘贴。</p>}
        <textarea ref={field} aria-label="二维码内容" value={text} onChange={event => { setPasteError(false); change(event.target.value); }} spellCheck={false} placeholder="输入或粘贴内容，自动生成二维码" />
        <footer>
          {length > 0 && <small>{length} / {MAX_QR_BYTES} 字节</small>}
          {tooLong ? <p role="alert">内容过长，请缩短后重试。</p> : dirty && <small>尚未复制或保存</small>}
        </footer>
      </section>
      <section className="picture-code">
        <header><h2>二维码预览</h2></header>
        <div className={text ? "picture-code-art" : "picture-code-art ink-empty"} aria-live="polite">
          {url ? <img alt="生成的二维码" src={url} /> : <>
            <QrCode size={76} strokeWidth={1.25} aria-hidden="true" />
            {error ? <p role="alert">{error}</p> : text.trim() && !tooLong && <small>生成中…</small>}
          </>}
        </div>
        <footer>
          <CopyButton png={url} onCopied={onExport} />
          <ExportButton key={url ? "ready" : "empty"} name="方寸二维码" data={url} onSaved={onExport} />
        </footer>
      </section>
    </div>
  );
}

export function QrPage() {
  const [read, setRead] = useState(false);
  const [draft, setDraft] = useState({ text: "", exported: false });
  const dirty = Boolean(draft.text.trim() && !draft.exported);
  // A delayed export only covers the draft that produced its image.
  const exported = () => setDraft(current => current === draft ? { ...draft, exported: true } : current);
  return (
    <ToolPage id="qr" note={read ? (isWindows() ? "本机识别" : "本机识别 · macOS 11 及以上") : "本机生成 · PNG"} actions={
      <div className="view-toggle picture-modes" role="group" aria-label="二维码工具" data-unsaved={dirty || undefined}>
        <button className={!read ? "active" : ""} aria-pressed={!read} onClick={() => setRead(false)}>生成二维码</button>
        <button className={read ? "active" : ""} aria-pressed={read} onClick={() => setRead(true)}>识别二维码</button>
      </div>
    }>
      {read ? <Reader qr /> : <Generator text={draft.text} dirty={dirty}
        change={text => setDraft({ text, exported: false })} onExport={exported} />}
    </ToolPage>
  );
}

async function convert(image: HTMLImageElement, width: number, height: number, format: Format, quality: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  try {
    if (format === "jpeg") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error("无法生成图片")), "image/" + format, quality / 100);
    });
    return { blob, url: await dataUrl(blob) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

type ExportSettings = { format: Format; quality: number };

function Resize({ source, settings, changeSettings }: {
  source: Source; settings: ExportSettings; changeSettings: (settings: ExportSettings) => void;
}) {
  const { format, quality } = settings;
  const image = source.picture?.image;
  const originalWidth = image?.naturalWidth || 0;
  const originalHeight = image?.naturalHeight || 0;
  const scale = image ? Math.min(1, MAX_EDGE / Math.max(originalWidth, originalHeight), Math.sqrt(MAX_PIXELS / (originalWidth * originalHeight))) : 1;
  const [width, setWidth] = useState(image ? Math.max(1, Math.floor(originalWidth * scale)) : 0);
  const [height, setHeight] = useState(image ? Math.max(1, Math.floor(originalHeight * scale)) : 0);
  const [locked, setLocked] = useState(true);
  const [result, setResult] = useState<Awaited<ReturnType<typeof convert>>>();
  const [error, setError] = useState("");
  const valid = [width, height].every(n => Number.isInteger(n) && n > 0 && n <= MAX_EDGE) && width * height <= MAX_PIXELS;

  useEffect(() => {
    setResult(undefined);
    setError("");
    if (!image || !valid) return;
    let active = true;
    const timeout = setTimeout(() => {
      void convert(image, width, height, format, quality)
        .then(output => { if (active) setResult(output); })
        .catch(() => { if (active) setError("图片处理失败，请缩小尺寸后重试。"); });
    }, 160);
    return () => { active = false; clearTimeout(timeout); };
  }, [width, height, quality, format, image, valid]);

  const filename = (source.picture?.file.name.replace(/\.[^.]+$/, "") || "图片") + "-方寸";
  const change = result && source.picture ? Math.trunc((result.blob.size / source.picture.file.size - 1) * 100) : 0;
  return (
    <div className="picture-desk picture-resize">
      <ImageWell source={source} kind="image" preview={result?.url} />
      <section className="picture-options">
        <header>
          <h2>输出设置</h2>
          <button className="picture-link" disabled={!image} onClick={() => {
            setWidth(Math.max(1, Math.floor(originalWidth * scale)));
            setHeight(Math.max(1, Math.floor(originalHeight * scale)));
            setLocked(true);
          }}><RotateCcw size={14} />重置尺寸</button>
        </header>
        <fieldset className="picture-dimensions" disabled={!image}>
          <label>宽度<input type="number" min={1} max={MAX_EDGE} placeholder="宽度 (px)" value={width || ""} onChange={event => {
            const next = Number(event.target.value);
            setWidth(next);
            if (locked && next) setHeight(Math.max(1, Math.round(next * originalHeight / originalWidth)));
          }} /></label>
          <button className="icon-button" aria-label="锁定原图比例" aria-pressed={locked} title={locked ? "解除比例锁定" : "恢复原图比例"}
            onClick={() => {
              if (!locked && width) setHeight(Math.max(1, Math.round(width * originalHeight / originalWidth)));
              setLocked(!locked);
            }}>{locked ? <Link2 size={17} /> : <Link2Off size={17} />}</button>
          <label>高度<input type="number" min={1} max={MAX_EDGE} placeholder="高度 (px)" value={height || ""} onChange={event => {
            const next = Number(event.target.value);
            setHeight(next);
            if (locked && next) setWidth(Math.max(1, Math.round(next * originalWidth / originalHeight)));
          }} /></label>
        </fieldset>
        {image && !valid && <p role="alert">宽高需为 1–8192 的整数，且总计不超过 1600 万像素。</p>}
        {scale < 1 && valid && <small>原图尺寸较大，已按画布限制缩小。</small>}
        <div className="picture-format" role="group" aria-label="输出格式">
          {(["jpeg", "png"] as const).map(type => (
            <button key={type} onClick={() => changeSettings({ ...settings, format: type })} aria-pressed={format === type}>
              <strong>{type.toUpperCase()}</strong>
              <small>{type === "jpeg" ? "压缩 · 白色背景" : "无损 · 保留透明"}</small>
            </button>
          ))}
        </div>
        {format === "jpeg" && <label className="picture-quality">图片质量 <strong>{quality}%</strong>
          <input type="range" aria-label="图片质量" aria-valuetext={`${quality}%`} min="1" max="100" value={quality}
            onChange={event => changeSettings({ ...settings, quality: Number(event.target.value) })} />
        </label>}
        {error && <p role="alert">{error}</p>}
        <footer>
          <small role="status">{result ? `${sizeLabel(result.blob.size)}${change ? " · " + (change > 0 ? "+" : "") + change + "%" : ""}` : image && valid && !error ? "处理中…" : null}</small>
          <ExportButton key={[width, height, quality, format].join("-")} data={source.loading ? undefined : result?.blob} name={filename} format={format} />
        </footer>
      </section>
    </div>
  );
}

export function ImagePage() {
  const source = usePicture();
  const [settings, setSettings] = useState<ExportSettings>({ format: "jpeg", quality: 85 });
  return <ToolPage id="image" note="本机处理 · 另存副本">
    <Resize source={source} key={source.picture?.id} settings={settings} changeSettings={setSettings} />
  </ToolPage>;
}
