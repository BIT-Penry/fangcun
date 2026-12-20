import { confirmAction } from "../../shared/confirmAction";
import { shortcut } from "../../shared/shortcut";
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, Check, Clipboard, Clock3, Copy, Download, Globe2, Palette, Pipette, RotateCcw } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { cleanText, dateFromTimestamp, detectTimestampUnit, formatJson, hexFromRgb, localDateTime, rgbFromHex, type TimestampUnit } from "./localConversions";
import { ToolPage } from "./ToolPage";
import { ColorWorkbench } from "./ColorWorkbench";
import "./localTools.css";

function CopyAction({ text, label, onCopied }: { text: string; label: string; onCopied?: () => void }) {
  const [status, setStatus] = useState("");
  const attempt = useRef(0);
  useEffect(() => { attempt.current++; setStatus(""); }, [text]);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 2200);
    return () => window.clearTimeout(timer);
  }, [status]);
  return <button type="button" className="utility-copy" disabled={!text} aria-label={label}
    onClick={async () => {
      const current = ++attempt.current;
      try {
        await navigator.clipboard.writeText(text);
        if (current !== attempt.current) return;
        onCopied?.();
        setStatus("已复制");
      } catch { if (current === attempt.current) setStatus("复制失败"); }
    }}>
    {status === "已复制" ? <Check size={14} /> : <Copy size={14} />}
    <span aria-live="polite">{status || label}</span>
  </button>;
}

interface WorkspaceProps {
  input: string;
  change: (value: string) => void;
  title: string;
  example: string;
  placeholder: string;
  outputTitle: string;
  output: string;
  children: ReactNode;
  copyLabel?: string;
  code?: boolean;
  confirmClear?: boolean;
}

function Workspace({ input, change, title, example, placeholder, outputTitle, output, children, copyLabel, code, confirmClear }: WorkspaceProps) {
  const [pasteFailed, setPasteFailed] = useState(false);
  const [copied, setCopied] = useState<{ input: string; output: string }>();
  // Markdown tracks its saved file separately, even when the source is copied.
  const dirty = confirmClear ?? Boolean(input && input !== example && (input !== copied?.input || output !== copied.output));
  const source = useRef<HTMLTextAreaElement>(null);
  const update = (value: string) => { setPasteFailed(false); change(value); };
  return (
    <div className="utility-workspace" data-unsaved={confirmClear === undefined && dirty || undefined}>
      <section>
        <header>
          <label htmlFor="utility-source">{title}</label>
          {input ? <button type="button" onClick={async () => {
            if (!dirty || await confirmAction(confirmClear === undefined
              ? "处理结果尚未复制，确定清空原文？" : "当前内容尚未保存，确定清空？")) {
              if (source.current?.value === input) update("");
            }
          }}>清空</button> : <>
            <button type="button" onClick={() => update(example)}>载入示例</button>
            <button type="button" onClick={async () => {
              try {
                const text = await navigator.clipboard.readText();
                if (source.current?.value === "") update(text);
              } catch { if (source.current?.value === "") setPasteFailed(true); }
            }}><Clipboard size={14} />粘贴</button>
          </>}
        </header>
        {pasteFailed && <p className="utility-error" role="alert">无法访问剪贴板，请在输入框中按 {shortcut("V")}。</p>}
        <textarea ref={source} id="utility-source" className={code ? "utility-code" : undefined} value={input} spellCheck={false}
          onChange={(event) => update(event.target.value)} placeholder={placeholder} />
      </section>
      <section className={!input ? "ink-empty" : undefined}>
        <header><h2>{outputTitle}</h2><CopyAction text={output} label={copyLabel || "复制结果"}
          onCopied={confirmClear === undefined ? () => setCopied({ input, output }) : undefined} /></header>
        {children}
      </section>
    </div>
  );
}

export function TextPage() {
  const [text, setText] = useState("");
  const [unwrap, setUnwrap] = useState(true);
  const [spaces, setSpaces] = useState(true);
  const result = cleanText(text, unwrap, spaces);

  return <ToolPage id="text" note="本机处理，离开后清空" actions={
    <div className="utility-actions">
      <label>合并 PDF 断行<button type="button" className="selection-switch" role="switch" aria-label="合并 PDF 断行" aria-checked={unwrap} onClick={() => setUnwrap(!unwrap)} /></label>
      <label>去除多余空格<button type="button" className="selection-switch" role="switch" aria-label="去除多余空格" aria-checked={spaces} onClick={() => setSpaces(!spaces)} /></label>
    </div>
  }>
    <Workspace title="原文" input={text} change={setText} output={result} outputTitle="处理结果"
      placeholder="输入文字，或粘贴从 PDF 复制的段落"
      example={"一个段落中多余的\n断行会合并。\n\nA short   paragraph with\nunnecessary line breaks."}>
      <textarea readOnly value={result} aria-label="处理结果" />
    </Workspace>
    {text && <div className="utility-stats">
      <span>原文 {Array.from(text).length} 字符</span>
      <span>结果 {Array.from(result).length} 字符</span>
      <span>{result.match(/\p{Script=Han}/gu)?.length ?? 0} 个汉字</span>
      <span>{result.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)?.length ?? 0} 个英文单词</span>
    </div>}
  </ToolPage>;
}

export function JsonPage() {
  const [input, setInput] = useState("");
  const [indent, setIndent] = useState(2);
  const { value, message } = formatJson(input, indent);
  return <ToolPage id="json" note="本机校验，离开后清空" actions={
    <div className="utility-actions">
      {value && <span className="utility-verified" role="status"><Check size={15} />校验通过</span>}
      <div className="view-toggle" role="group" aria-label="输出格式">
        {[2, 4, 0].map((n) => <button type="button" key={n} className={n === indent ? "active" : ""} aria-pressed={n === indent}
          onClick={() => setIndent(n)}>{n ? `${n} 空格` : "压缩"}</button>)}
      </div>
    </div>
  }>
    <Workspace title="JSON 原文" input={input} change={setInput} output={value} outputTitle={indent ? "格式化结果" : "压缩结果"}
      placeholder="输入或粘贴 JSON 数据" example={'{"project":"方寸","tools":["翻译","查词"],"local":true}'} code>
      {message ? <p className="utility-error" role="alert">{message}</p> :
        <textarea className="utility-code" readOnly value={value} aria-label="JSON 结果" />}
    </Workspace>
  </ToolPage>;
}

const MARKDOWN_SAMPLE = "# 阅读笔记\n\n用 **Markdown** 整理一条公式。\n\n$$\nE = mc^2\n$$\n\n| 符号 | 含义 |\n| --- | --- |\n| $m$ | 质量 |\n| $c$ | 光速 |";

export function MarkdownPage() {
  const [source, setSource] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const dirty = Boolean(source && source !== MARKDOWN_SAMPLE && source !== saved);
  const preview = useDeferredValue(source);

  const saveMarkdown = async () => {
    setSaving(true);
    setSaveError(false);
    try {
      const path = await save({ defaultPath: "方寸笔记.md", filters: [{ name: "Markdown", extensions: ["md"] }] });
      if (path) {
        await writeTextFile(path, source);
        setSaved(source);
      }
    } catch { setSaveError(true); }
    finally { setSaving(false); }
  };

  return <ToolPage id="markdown" note="预览不加载远程图片，离开前请另存" actions={
    <div className="utility-actions">
      <span role="status" data-unsaved={dirty || saving || undefined} data-save-pending={saving || undefined}>
        {saveError ? "保存失败，请重试或复制源码" : dirty ? "尚未保存" : saved && source === saved && "已保存 Markdown 文件"}
      </span>
      <button type="button" className="button-secondary" onClick={() => void saveMarkdown()} disabled={!source || saving}>
        <Download size={15} />{saving ? "保存中…" : "另存为 .md"}
      </button>
    </div>
  }>
    <Workspace title="Markdown" input={source} change={(text) => { setSource(text); setSaveError(false); }} output={source} outputTitle="实时预览"
      placeholder="用 Markdown 写下内容，使用 $…$ 插入公式" copyLabel="复制源码" code
      example={MARKDOWN_SAMPLE} confirmClear={dirty}>
      <article className="markdown-preview utility-preview" aria-label="实时预览">
        {preview && <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, { trust: false }]]}
          components={{
            img: ({ alt }) => <span className="utility-muted">[图片{alt ? " · " + alt : ""}]</span>,
            a: ({ children }) => <span className="utility-link">{children}</span>,
          }}>{preview}</ReactMarkdown>}
      </article>
    </Workspace>
  </ToolPage>;
}

const ZONES = [
  ["Asia/Shanghai", "北京"], ["Asia/Tokyo", "东京"], ["Asia/Singapore", "新加坡"],
  ["Asia/Kolkata", "新德里"], ["Australia/Sydney", "悉尼"], ["Europe/London", "伦敦"],
  ["Europe/Paris", "巴黎"], ["America/New_York", "纽约"], ["America/Los_Angeles", "洛杉矶"], ["UTC", "UTC"],
];

function TimeResult({ title, value }: { title: string; value: string }) {
  return <div className="utility-time-result">
    <span>{title}</span><output>{value || "—"}</output><CopyAction label={title === "UTC" ? "复制 UTC" : `复制${title}`} text={value} />
  </div>;
}

export function TimePage() {
  const [timestamp, setTimestamp] = useState(() => String(Date.now()));
  const [unit, setUnit] = useState<TimestampUnit>("auto");
  const [zone, setZone] = useState("America/New_York");
  const date = dateFromTimestamp(timestamp, unit);
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const targetFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "short",
  });
  const parts = date ? targetFormat.formatToParts(date) : [];
  const part = (key: string) => parts.find((item) => item.type === key)?.value;
  const clock = date ? [part("hour"), part("minute"), part("second")].join(":") : "";
  const day = date ? [part("year"), part("month"), part("day")].join("/") : "";
  const setDate = (value: number) => {
    if (!Number.isFinite(value)) { setTimestamp(""); return; }
    const useMillis = unit === "milliseconds" || (unit === "auto" && Math.abs(value) >= 1e11);
    setTimestamp(String(useMillis ? value : value / 1000));
  };

  return <ToolPage id="time" actions={
    <button type="button" className="button-secondary time-now" onClick={() => setDate(Date.now())}><RotateCcw size={14} />现在</button>
  }>
    <section className="utility-time-card">
      <div className="utility-time-fields">
        <div>
          <label htmlFor="unix-time"><Clock3 size={17} />Unix 时间戳</label>
          <div>
            <input type="text" id="unix-time" value={timestamp} placeholder="输入时间戳" spellCheck={false} onChange={(e) => setTimestamp(e.target.value)} />
            <select aria-label="输入单位" title="自动识别时，12 位及以上的整数按毫秒计算" value={unit} onChange={(e) => setUnit(e.target.value as TimestampUnit)}>
              <option value="auto">{date && unit === "auto" ? (detectTimestampUnit(timestamp) === "milliseconds" ? "自动 · 毫秒" : "自动 · 秒") : "自动识别"}</option><option value="seconds">秒</option><option value="milliseconds">毫秒</option>
            </select>
          </div>
        </div>
        <div>
          <header><label htmlFor="local-time"><CalendarClock size={17} />本机时间</label><span>{localZone}</span></header>
          <div>
            <input type="datetime-local" step="0.001" id="local-time" value={date ? localDateTime(date) : ""}
              onChange={(e) => setDate(new Date(e.target.value).getTime())} />
          </div>
        </div>
      </div>
      {timestamp && !date && <p className="utility-error" role="alert">时间戳无效，请检查单位和数值范围。</p>}
      <div className="utility-time-zone">
        <div>
          <label htmlFor="target-zone"><Globe2 size={17} />目标时区</label>
          <select id="target-zone" value={zone} onChange={(e) => setZone(e.target.value)}>
            {ZONES.map(([id, city]) => <option key={id} value={id}>{city === id ? id : `${city} · ${id}`}</option>)}
          </select>
        </div>
        <div className="time-output">
          <strong>{clock || "—"}</strong>
          {date && <span>{day} · {part("timeZoneName")}</span>}
        </div>
        <CopyAction label="复制目标时间" text={date ? `${day} ${clock} ${part("timeZoneName")}` : ""} />
      </div>
    </section>
    <section className="utility-time-card" aria-label="时间换算结果">
      <TimeResult title="秒" value={date ? String(date.getTime() / 1000) : ""} />
      <TimeResult title="毫秒" value={date ? String(date.getTime()) : ""} />
      <TimeResult title="UTC" value={date?.toISOString() ?? ""} />
    </section>
  </ToolPage>;
}

const SWATCHES = ["#9E4A2F", "#D08953", "#D6B56C", "#70977E", "#397F81", "#507EA9", "#796BA2", "#AC6375", "#263544", "#F2EDE5"];

type Dropper = new () => { open: () => Promise<{ sRGBHex: string }> };

export function ColorPage() {
  const [hex, setHex] = useState(SWATCHES[0]);
  const [rgb, setRgb] = useState(() => rgbFromHex(hex)!);
  const [message, setMessage] = useState("");
  const [picking, setPicking] = useState(false);
  const EyeDropper = (window as Window & { EyeDropper?: Dropper }).EyeDropper;
  const color = hexFromRgb(rgb);
  const hexValid = Boolean(rgbFromHex(hex));
  const valid = Boolean(color && hexValid);

  const select = (value: string) => {
    setMessage("");
    setHex(value);
    const result = rgbFromHex(value);
    if (result) setRgb(result);
  };

  const sample = async () => {
    if (!EyeDropper || picking) return;
    setMessage("");
    setPicking(true);
    try { select((await new EyeDropper().open()).sRGBHex.toUpperCase()); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setMessage("取色失败，请改用系统调色板。");
    } finally { setPicking(false); }
  };

  return <ColorWorkbench picked={valid ? color : null}>
    <div className="utility-palette">
      <div>
        <label className="utility-color-chip" title="打开系统调色板" style={{ backgroundColor: valid ? color! : "var(--surface-muted)" }}>
          <input type="color" aria-label="系统调色板" value={valid ? color! : SWATCHES[0]}
            onChange={(e) => select(e.target.value.toUpperCase())} />
          <span><Palette size={16} />选择颜色</span>
        </label>
        <div className="utility-palette-foot">
          <strong>{valid ? color : "色值无效"}</strong>
          {EyeDropper && <button type="button" className="button-secondary" onClick={() => void sample()} disabled={picking}>
            <Pipette size={15} />屏幕取色
          </button>}
        </div>
      </div>
      <div className="utility-color-fields">
        <header><label htmlFor="hex">HEX</label><CopyAction label="复制 HEX" text={valid ? color! : ""} /></header>
        <input id="hex" value={hex} spellCheck={false} onChange={(e) => select(e.target.value)} aria-invalid={!hexValid}
          aria-describedby={!hexValid ? "hex-error" : undefined} />
        {!hexValid && <p id="hex-error" className="utility-error" role="alert">请输入 3 位或 6 位十六进制数，可省略 #。</p>}
        <header><label htmlFor="rgb">RGB</label><CopyAction label="复制 RGB" text={valid ? `rgb(${rgbFromHex(hex)})` : ""} /></header>
        <input id="rgb" value={rgb} spellCheck={false} onChange={(e) => {
          const value = e.target.value;
          setMessage("");
          setRgb(value);
          const result = hexFromRgb(value);
          if (result) setHex(result);
        }} aria-invalid={!color} aria-describedby={!color ? "rgb-error" : undefined} />
        {!color && <p id="rgb-error" className="utility-error" role="alert">请输入三个 0 到 255 的整数，用空格或逗号分隔。</p>}
        {message && <p className="utility-error" role="alert">{message}</p>}
      </div>
    </div>
    <div className="utility-swatches" role="group" aria-label="推荐配色">
      {SWATCHES.map((value) => <button type="button" key={value} style={{ backgroundColor: value }} title={value}
        aria-label={`选择 ${value}`} aria-pressed={valid && color === value} onClick={() => select(value)} />)}
    </div>
  </ColorWorkbench>;
}
