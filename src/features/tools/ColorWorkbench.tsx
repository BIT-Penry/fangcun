import { confirmAction } from "../../shared/confirmAction";
import { FeatureGuide } from "../guide/Guide";
import { tip } from "../guide/tips";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, Plus, Shuffle, Sparkles, Trash2 } from "lucide-react";
import { generateColorPalettes, getAiServiceConfig, type AiServiceConfig, type ColorScheme } from "../../shared/aiService";
import { ImageWell, usePicture } from "./ImageTools";
import { ToolPage } from "./ToolPage";
import { PalettePreview, SchemeThumbnail } from "./PalettePreview";
import { completePalette, contrastOnWhite, exportColors, FORMATS, imagePalette, PALETTE_KEY, PRESETS, readPalettes,
  type Format } from "./palette";
import "./palette.css";

const tabs = ["取色与转换", "智能配色", "图片取色", "我的色板"];
const counts = [2, 3, 4, 5, 6, 7, 8];

function Strip({ colors }: { colors: string[] }) {
  return <span className="palette-strip">{colors.map((c, i) => <span key={i} style={{ background: c }} />)}</span>;
}

function CopyColor({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const single = text === label;
  return <button className={single ? "palette-value" : "button-primary"} title={single ? "复制色值" : text}
    onClick={async () => {
      try { await navigator.clipboard.writeText(text); setStatus("已复制"); }
      catch { setStatus("复制失败"); }
    }}>
    {status === "已复制" ? <Check size={15} /> : !single && <Copy size={15} />}
    <span aria-live="polite">{status || label}</span>
  </button>;
}

function AiSuggestions({ colors, apply }: { colors: string[]; apply: (scheme: ColorScheme) => void }) {
  const [config, setConfig] = useState<AiServiceConfig | null>();
  const [request, setRequest] = useState("");
  const [mode, setMode] = useState("保留主色");
  const [results, setResults] = useState<ColorScheme[]>([]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const busy = progress !== null;
  useEffect(() => {
    let active = true;
    void getAiServiceConfig().then(c => { if (active) setConfig(c); }).catch(() => { if (active) setConfig(null); });
    return () => { active = false; };
  }, []);

  if (config === undefined) return <p role="status">正在读取智能服务…</p>;
  if (!config?.configured) return <div className="palette-row palette-panel">
    <span>{config ? "使用 AI 推荐需先配置模型" : "无法读取智能服务配置"}</span>
    <Link className="button-secondary" to="/settings#ai">设置智能服务</Link>
  </div>;

  const generate = async () => {
    if (busy || !request.trim()) return;
    setProgress(0);
    setError("");
    const reference = mode === "保留主色" ? colors.slice(0, 1) : mode === "参考整组" ? colors : [];
    let active = true;
    try {
      const schemes = await generateColorPalettes(request.trim(), colors.length, reference, rows => {
        if (!active) return;
        setResults(rows);
        setProgress(rows.length);
      });
      setResults(schemes);
    }
    catch (reason) { setError(typeof reason === "string" ? reason : "生成失败，请稍后重试"); }
    finally { active = false; setProgress(null); }
  };
  return <div className="palette-ai palette-panel">
    <textarea aria-label="配色需求" rows={2} maxLength={500} disabled={busy}
      placeholder="例如，论文白底折线图，突出本文方法，其余系列用冷色，便于黑白打印。"
      value={request} onChange={e => setRequest(e.target.value)} />
    <div className="palette-row">
      <span className="palette-muted">仅发送需求、色数和所选参考色至 {config.displayName || config.model}</span>
      <select aria-label="参考方式" value={mode} disabled={busy} onChange={e => setMode(e.target.value)}>
        <option>保留主色</option><option>参考整组</option><option>不参考</option>
      </select>
      <button className="button-primary" aria-live="polite" disabled={busy || !request.trim()} onClick={generate}>
        {busy ? "生成中 · " + progress + "/3" : "生成三组 · " + colors.length + " 色"}
      </button>
    </div>
    {error && <p role="alert">{error} <Link to="/settings#ai">检查智能服务</Link></p>}
    {results.length > 0 && <div className="palette-options" aria-label="AI 推荐结果">
      {results.map((scheme, i) => <button key={i} disabled={progress === 0}
        aria-pressed={scheme.colors.join() === colors.join()} onClick={() => apply(scheme)}>
        <SchemeThumbnail colors={scheme.colors} /><Strip colors={scheme.colors} />{scheme.name}
      </button>)}
    </div>}
  </div>;
}

function sampleImage(image: HTMLImageElement, count: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 160;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.drawImage(image, 0, 0, 160, 160);
  return imagePalette(ctx.getImageData(0, 0, 160, 160).data, count);
}

export function ColorWorkbench({ picked, children }: { picked: string | null; children: ReactNode }) {
  const [tab, setTab] = useState(tabs[0]);
  const [colors, setColors] = useState(() => PRESETS[0].colors.slice(0, 4));
  const [family, setFamily] = useState(0);
  const [round, setRound] = useState(0);
  const [format, setFormat] = useState<Format>("Matplotlib");
  const [ai, setAi] = useState<"unused" | "open" | "closed">("unused");
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<ColorScheme[] | null>(() => {
    try { return readPalettes(); } catch { return null; }
  });
  const [warning, setWarning] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const warningRef = useRef<HTMLParagraphElement>(null);
  const draftVersion = useRef(0);
  useLayoutEffect(() => { draftVersion.current++; }, [name, colors, tab]);
  const [imageCount, setImageCount] = useState(4);
  const source = usePicture(tab === "图片取色");
  const extracted = useMemo(() => {
    try { return source.picture ? sampleImage(source.picture.image, imageCount) : []; }
    catch { return []; }
  }, [source.picture, imageCount]);
  const pale = colors.some(c => contrastOnWhite(c) < 3);
  const repeated = new Set(colors).size !== colors.length;

  const alreadySaved = saved?.some(p => p.name === name.trim() && p.colors.join() === colors.join());
  // Keep protecting a failed save while the user clears the name to choose another.
  const dirty = !alreadySaved && (saveFailed || Boolean(name.trim()));
  const open = async (scheme: ColorScheme, nextFamily = family) => {
    const current = draftVersion.current;
    if (dirty && (scheme.name !== name || scheme.colors.join() !== colors.join())) {
      if (!await confirmAction("当前色板尚未保存，确定放弃更改并换用这组配色？") || draftVersion.current !== current) return;
    }
    setFamily(nextFamily);
    setColors(scheme.colors);
    setName(scheme.name);
    setRound(0);
    setWarning("");
    setSaveFailed(false);
    setTab("智能配色");
  };

  const warn = (message: string) => {
    setWarning(message);
    requestAnimationFrame(() => warningRef.current?.scrollIntoView?.({ block: "nearest" }));
  };
  const updateSaved = (next: ColorScheme[]) => {
    try {
      const latest = readPalettes();
      if (JSON.stringify(latest) !== JSON.stringify(saved)) {
        setSaved(latest);
        warn("其他窗口更改了色板，已刷新列表，请核对后重试");
        return false;
      }
      localStorage.setItem(PALETTE_KEY, JSON.stringify(next));
      setSaved(next);
      setWarning("");
      return true;
    } catch {
      warn("无法写入本机色板，请检查可用空间后重试");
      return false;
    }
  };
  const save = () => {
    if (!saved || !name.trim() || alreadySaved) return;
    if (saved.some(p => p.name === name.trim())) {
      setSaveFailed(true);
      warn("已存在同名色板，请换个名称");
      return;
    }
    setSaveFailed(!updateSaved([{ name: name.trim(), colors }, ...saved]));
  };
  const selectFamily = (i: number) => open({ name: "", colors: PRESETS[i].colors.slice(0, colors.length) }, i);
  const feedback = (!saved || warning) && <p ref={warningRef} role="alert" className="palette-warning">
    {warning || "无法读取本机色板，已暂停写入"}
  </p>;

  const navigation = <div className="view-toggle palette-navigation" role="group" aria-label="配色工作台">
      {tabs.map(item => <button key={item} className={tab === item ? "active" : ""} aria-pressed={tab === item} onClick={() => {
        setTab(item); setWarning("");
      }}>{item}</button>)}
    </div>;
  return <ToolPage id="color" actions={navigation}><div className="palette-workbench" data-unsaved={dirty || undefined}>
    {tab === "取色与转换" && <>
      {children}
      <div className="palette-actions"><button className="button-primary" disabled={!picked}
        onClick={() => picked && open({ name: "", colors: completePalette([picked], colors.length, family) })}>
        用作配色主色
      </button></div>
    </>}
    {tab === "智能配色" && <FeatureGuide name="palette" />}
    <div hidden={tab !== "智能配色"}>
      <div className="palette-row palette-toolbar">
        <div className="view-toggle" role="group" aria-label="预设方案">
          {PRESETS.map((preset, i) => <button key={preset.name} className={family === i ? "active" : ""}
            aria-pressed={family === i} onClick={() => selectFamily(i)}>
            <i style={{ background: preset.colors[0] }} />{preset.name}
          </button>)}
        </div>
        <select aria-label="颜色数量" value={colors.length}
          onChange={e => setColors(completePalette(colors, Number(e.target.value), family))}>
          {counts.map(n => <option key={n} value={n}>{n} 色</option>)}
        </select>
        <button className="button-secondary" {...tip("palette")} aria-expanded={ai === "open"}
          onClick={() => setAi(ai === "open" ? "closed" : "open")}>
          <Sparkles size={16} />AI 推荐
        </button>
      </div>
      {ai !== "unused" && <div hidden={ai !== "open"}><AiSuggestions colors={colors} apply={open} /></div>}
      <div className="palette-layout">
        <section className="palette-panel palette-editor">
          <header className="palette-row"><h2>配色方案</h2>
            <button className="picture-link" onClick={() => selectFamily(family)}>重置</button>
          </header>
          {colors.map((c, i) => <div key={i} className="palette-row">
            <label className="palette-field">
              <span style={{ background: c }}><input type="color" value={c} onChange={e =>
                setColors(colors.map((value, j) => j === i ? e.target.value.toUpperCase() : value))} /></span>
              {i ? "基线 " + String.fromCharCode(64 + i) : "本文方法"}
            </label>
            <CopyColor key={c} text={c} label={c} />
          </div>)}
          {(repeated || pale) && <p className="palette-muted">{repeated ? "部分颜色重复，请调整色值" : "部分颜色在白底上偏浅"}</p>}
          <button className="button-secondary" onClick={() => {
            setRound(round + 1);
            setColors(completePalette(colors.slice(0, 1), colors.length, family, round + 1));
          }}><Shuffle size={14} />保留主色，换一组</button>
        </section>
        <section className="palette-panel palette-chart">
          <PalettePreview colors={colors} />
          <footer className="palette-row">
            <span className="palette-muted">示例数据</span>
            <select aria-label="复制格式" value={format} onChange={e => setFormat(e.target.value as Format)}>
              {FORMATS.map(f => <option key={f}>{f}</option>)}
            </select>
            <CopyColor key={colors.join() + format} text={exportColors(colors, format)} label="复制配色" />
          </footer>
        </section>
      </div>
      <form className="palette-row palette-save" onSubmit={e => { e.preventDefault(); save(); }}>
        <input data-tour="palette-name" aria-label="色板名称" placeholder="给这组配色起个名字" value={name} maxLength={32}
          onChange={e => { setName(e.target.value); setWarning(""); }} />
        {tab === "智能配色" && feedback}
        <button className="button-primary" disabled={!saved || !name.trim() || alreadySaved}>
          {alreadySaved ? <><Check size={15} />已保存</> : <><Plus size={15} />保存色板</>}
        </button>
      </form>
    </div>
    {tab === "图片取色" && <div className="picture-desk">
      <ImageWell source={source} kind="image" />
      <section>
        <header><h2>图片主色</h2>
          <select value={imageCount} aria-label="提取色数" onChange={e => setImageCount(Number(e.target.value))}>
            {counts.map(n => <option key={n} value={n}>最多 {n} 色</option>)}
          </select>
        </header>
        {extracted.length ? <>
          <Strip colors={extracted} />
          {extracted.map(c => <div className="palette-row" key={c}>
            <span className="palette-sample" style={{ background: c }} />
            <CopyColor text={c} label={c} />
          </div>)}
        </> : <p>{source.picture ? "未能提取可见颜色，请更换图片" : "图片只在本机处理"}</p>}
        <footer><button className="button-primary" disabled={!extracted.length || source.loading}
          onClick={() => open({ name: "", colors: completePalette(extracted, Math.max(2, extracted.length), family) })}>
          {extracted.length === 1 ? "用作配色主色" : "带入智能配色"}
        </button></footer>
      </section>
    </div>}
    {tab === "我的色板" && saved && (saved.length ? <div className="palette-saved">
      {saved.map((item, i) => <section key={item.name} className="palette-panel">
        <button className="palette-restore" onClick={() => open(item)}><Strip colors={item.colors} />{item.name}</button>
        <div className="palette-row">
          <CopyColor text={exportColors(item.colors, "HEX")} label="复制 HEX" />
          <button className="picture-link" aria-label={"删除色板 " + item.name} onClick={async () => {
            const current = draftVersion.current;
            if (!await confirmAction("确定删除色板「" + item.name + "」？") || current !== draftVersion.current) return;
            if (updateSaved(saved.filter((_, j) => j !== i)) && alreadySaved && item.name === name.trim()) {
              setName("");
              setSaveFailed(false);
            }
          }}><Trash2 size={15} />删除</button>
        </div>
      </section>)}
    </div> : <div className="palette-panel palette-empty"><h2>还没有保存的色板</h2>
      <button className="button-secondary" onClick={() => setTab("智能配色")}>去配色</button>
    </div>)}
    {tab === "我的色板" && feedback}
  </div></ToolPage>;
}
