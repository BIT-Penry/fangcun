import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BookOpen, Copy, Languages, MoveDiagonal2, Pin, PinOff, X, Zap } from "lucide-react";
import { startTranslation } from "./translationService";
import { TranslationResult } from "./TranslationResult";
import "./selectionBar.css";

export function SelectionBar() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("");
  const [output, setOutput] = useState("");
  const [dictionary, setDictionary] = useState(false);
  const [target, setTarget] = useState<"zh" | "en">("zh");
  const [pinned, setPinned] = useState(false);
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [selectionPending, setSelectionPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const revision = useRef(0);
  const request = useRef<ReturnType<typeof startTranslation> | null>(null);
  const autoTranslateRef = useRef(false);
  const targetRef = useRef<"zh" | "en">("zh");
  const reset = ({ keepPinned = false, keepAutoTranslate = false, keepTarget = false } = {}) => {
    revision.current++;
    void request.current?.cancel().catch(() => {}); request.current = null;
    setSource(""); setOutput(""); setError(""); setBusy(false); setCopied(false); setSelectionPending(false); setPinned(keepPinned);
    if (!keepAutoTranslate) { autoTranslateRef.current = false; setAutoTranslate(false); }
    if (!keepTarget) { targetRef.current = "zh"; setTarget("zh"); }
  };
  const runTranslation = async (text: string, mode: "translate" | "dictionary", language: "zh" | "en", version: number) => {
    setBusy(true); setSelectionPending(false); setDictionary(mode === "dictionary");
    try {
      const active = startTranslation(text, mode === "dictionary" ? "zh" : language, (delta) => { if (version === revision.current) setOutput((value) => value + delta); }, undefined, mode === "dictionary" ? "" : undefined);
      request.current = active;
      const result = await active.result;
      if (version === revision.current) setOutput(result);
    } catch (e) { if (version === revision.current) setError(String(e)); }
    finally { if (version === revision.current) { setBusy(false); request.current = null; } }
  };
  const loadPinnedSelection = async () => {
    reset({ keepPinned: true, keepAutoTranslate: true, keepTarget: true });
    const version = revision.current;
    setDictionary(false);
    try {
      const text = await invoke<string>("selection_bar_action", { action: "translate" });
      if (version !== revision.current) return;
      setSource(text);
      if (autoTranslateRef.current) void runTranslation(text, "translate", targetRef.current, version);
      else setSelectionPending(true);
    } catch (e) { if (version === revision.current) setError(String(e)); }
  };
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<boolean>("selection-bar-reset", (event) => {
      if (event.payload) void loadPinnedSelection();
      else reset();
    }).then((off) => { if (disposed) off(); else unlisten = off; }).catch((e) => setError(String(e)));
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { reset(); void invoke("selection_bar_action", { action: "dismiss" }); } };
    window.addEventListener("keydown", escape);
    return () => { disposed = true; unlisten?.(); revision.current++; void request.current?.cancel().catch(() => {}); window.removeEventListener("keydown", escape); };
  }, []);
  const action = async (action: "translate" | "dictionary" | "dismiss") => {
    if (action === "dismiss") { reset(); await invoke("selection_bar_action", { action }); return; }
    reset({ keepPinned: pinned, keepAutoTranslate: pinned, keepTarget: pinned }); const version = revision.current;
    setDictionary(action === "dictionary");
    try {
      const text = await invoke<string>("selection_bar_action", { action });
      if (version !== revision.current) return;
      setSource(text);
      const estimatedHeight = action === "dictionary"
        ? Math.min(560, Math.max(180, 180 + Math.ceil(text.length / 80) * 24))
        : 180;
      if (!pinned) void invoke("selection_bar_resize", { height: estimatedHeight });
      await runTranslation(text, action, targetRef.current, version);
    } catch (e) { if (version === revision.current) setError(String(e)); }
  };
  const changeTarget = async (language: "zh" | "en") => {
    targetRef.current = language; setTarget(language); setOutput(""); setError(""); setSelectionPending(false);
    if (!source || dictionary) return;
    revision.current++;
    const version = revision.current;
    void request.current?.cancel().catch(() => {});
    setBusy(true);
    try {
      const active = startTranslation(source, language, (delta) => { if (version === revision.current) setOutput((value) => value + delta); });
      request.current = active;
      const result = await active.result;
      if (version === revision.current) setOutput(result);
    } catch (e) { if (version === revision.current) setError(String(e)); }
    finally { if (version === revision.current) { setBusy(false); request.current = null; } }
  };
  const togglePinned = async () => {
    try {
      const next = await invoke<boolean>("set_selection_bar_pinned", { pinned: !pinned });
      setPinned(next);
      if (!next) { autoTranslateRef.current = false; setAutoTranslate(false); }
    }
    catch (e) { setError(String(e)); }
  };
  const toggleAutoTranslate = () => {
    const next = !autoTranslate;
    autoTranslateRef.current = next;
    setAutoTranslate(next);
  };
  const startDragging = () => {
    void getCurrentWindow().startDragging().catch((e) => setError(`无法移动浮窗：${String(e)}`));
  };
  const startResizing = () => {
    void getCurrentWindow().startResizeDragging("SouthEast").catch((e) => setError(`无法调整浮窗大小：${String(e)}`));
  };
  return <section className={`selection-shell${source ? " expanded" : ""}`} aria-label="划词操作">
    <div className="selection-bar">
      <button title="翻译所选文字" aria-label="翻译" disabled={busy} onClick={() => void action("translate")}><Languages size={16} /></button>
      <button title="查询单词或短语释义" aria-label="查词" disabled={busy} onClick={() => void action("dictionary")}><BookOpen size={15} /></button>
      {source && <span className="selection-drag-region" title="按住拖动浮窗" onMouseDown={(event) => { if (event.button === 0) startDragging(); }}>{dictionary ? "词语释义" : `译为 ${target === "en" ? "English" : "简体中文"}`}</span>}
      {source && pinned && <button className={autoTranslate ? "is-active" : ""} title={autoTranslate ? "关闭自动翻译，新选区需手动点击翻译" : "开启自动翻译，新选区将直接翻译"} aria-label={autoTranslate ? "关闭自动翻译" : "开启自动翻译"} aria-pressed={autoTranslate} onClick={toggleAutoTranslate}><Zap size={15} /></button>}
      {source && <button className={pinned ? "is-active" : ""} title={pinned ? "取消固定，点击别处将收起" : "固定浮窗，点击别处也不收起"} aria-label={pinned ? "取消固定浮窗" : "固定浮窗"} aria-pressed={pinned} onClick={() => void togglePinned()}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>}
      <button title="关闭浮条（Esc）" aria-label="关闭浮条" onClick={() => void action("dismiss").catch((e) => setError(String(e)))}><X size={15} /></button>
    </div>
    {source && <div className="selection-result">
      {!dictionary && <label className="selection-target">原文自动识别 · 译为 <select aria-label="目标语言" value={target} disabled={busy} onChange={(event) => void changeTarget(event.target.value as "zh" | "en")}><option value="en">English</option><option value="zh">简体中文</option></select></label>}
      {dictionary && <p className="selection-source" title={source}>{source}</p>}
      <div aria-label="划词结果" aria-busy={busy}>{selectionPending
        ? <div className="selection-pending"><strong>已获取新选区</strong><span>点击左上角翻译或查词；也可开启自动翻译。</span></div>
        : <TranslationResult text={output} busy={busy} dictionary={dictionary} />}</div>
      {busy && <p role="status">正在{dictionary ? "查词" : "翻译"}…</p>}
      {output && <button className="selection-copy" onClick={() => void navigator.clipboard.writeText(output).then(() => setCopied(true)).catch(() => setError("复制失败"))}><Copy size={13} />{copied ? "已复制" : "复制源码"}</button>}
    </div>}
    {error && <p className="selection-error" role="alert" title={error}>{error}</p>}
    {source && <button className="selection-resize-handle" title="拖动调整浮窗大小" aria-label="调整浮窗大小" onMouseDown={(event) => { if (event.button === 0) startResizing(); }}><MoveDiagonal2 size={13} /></button>}
  </section>;
}
