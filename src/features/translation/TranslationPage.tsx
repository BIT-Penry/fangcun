import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowLeftRight, ChevronDown, ClipboardPaste, Copy, ImageUp, Languages, Pin, SlidersHorizontal, Square, Trash2, X } from "lucide-react";
import { Link } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getAiServiceConfig, type AiServiceConfig } from "../../shared/aiService";
import { TranslationResult } from "./TranslationResult";
import { TranslationImageViewer } from "./TranslationImageViewer";
import { DictionaryPage, TranslationNav } from "./DictionaryPage";
import { isChineseOnly, renderedTranslationText } from "./translationText";
import { readTranslationImage } from "./translationImage";
import {
  getShortcutStatus, getTranslationSelection, openTranslationPopup, requestAccessibility,
  setShortcutEnabled, startTranslation, type ShortcutStatus, type TranslationTarget,
  getTranslationBackground, saveTranslationBackground,
} from "./translationService";

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export function TranslationPage({ popup = false }: { popup?: boolean }) {
  const [text, setText] = useState("");
  const [target, setTarget] = useState<TranslationTarget>("zh");
  const [output, setOutput] = useState("");
  const [showSource, setShowSource] = useState(false);
  const [selection, setSelection] = useState<{ term: string; context: string } | null>(null);
  const [lookupSelection, setLookupSelection] = useState<{ term: string; context: string } | null>(null);
  const outputRef = useRef<HTMLDivElement>(null);
  const lookupCloseRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!lookupSelection) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    lookupCloseRef.current?.focus();
    return () => previousFocus?.focus();
  }, [lookupSelection]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<false | "plain" | "source">(false);
  const [imageViewer, setImageViewer] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [image, setImage] = useState("");
  const [imageLoading, setImageLoading] = useState(false);
  const imageGeneration = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const [config, setConfig] = useState<AiServiceConfig | null>(null);
  const [shortcut, setShortcut] = useState<ShortcutStatus | null>(null);
  const [changingShortcut, setChangingShortcut] = useState(false);
  const [barEnabled, setBarEnabled] = useState(false);
  const [changingBar, setChangingBar] = useState(false);
  const [dictionaryResult, setDictionaryResult] = useState(false);
  useEffect(() => {
    if (!popup) void invoke<boolean>("selection_bar_enabled").then(setBarEnabled).catch(() => {});
  }, [popup]);
  const [background, setBackground] = useState("");
  const [savedBackground, setSavedBackground] = useState<string | null>(null);
  const [savingBackground, setSavingBackground] = useState(false);
  const [backgroundMessage, setBackgroundMessage] = useState("");
  const active = useRef<ReturnType<typeof startTranslation> | null>(null);
  const generation = useRef(0);
  const latestSelection = useRef(0);
  const backgroundDirty = useRef(false);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void getTranslationBackground().then((value) => {
        if (!alive || backgroundDirty.current) return;
        setBackground(value); setSavedBackground(value);
      }).catch((e) => { if (alive) setBackgroundMessage(messageOf(e)); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, []);

  const saveBackground = async () => {
    setSavingBackground(true); setBackgroundMessage("");
    try {
      await saveTranslationBackground(background);
      setSavedBackground(background); backgroundDirty.current = false;
      setBackgroundMessage("已保存，下一次翻译生效（翻译页与浮窗共用）");
    } catch (e) { setBackgroundMessage(messageOf(e)); }
    finally { setSavingBackground(false); }
  };

  const stop = useCallback(() => {
    generation.current += 1;
    const request = active.current;
    active.current = null;
    if (request) void request.cancel().catch((e) => setError(messageOf(e)));
    setBusy(false);
  }, []);

  const translate = useCallback(async (source: string, language: TranslationTarget, screenshot?: string, dictionary = false) => {
    stop();
    setDictionaryResult(dictionary);
    setCopied(false);
    setOutput("");
    setError("");
    setMessage("");
    if (!source.trim() && !screenshot) { setError("请先输入要翻译的文本"); return; }
    if ([...source].length > 8000) { setError("单次最多翻译 8000 字，请分段翻译"); return; }
    if (!dictionary && !screenshot && language === "zh" && isChineseOnly(source)) {
      setOutput(source);
      setMessage("原文已是中文，未调用 API；如需英译，请将目标语言切换为 English。");
      return;
    }
    const current = generation.current;
    setBusy(true);
    setMessage("正在连接翻译服务…");
    try {
      const onDelta = (delta: string) => {
        if (current !== generation.current) return;
        setOutput((value) => value + delta);
        setMessage("正在翻译…");
      };
      const request = dictionary ? startTranslation(source, language, onDelta, undefined, "") : screenshot ? startTranslation(source, language, onDelta, screenshot) : startTranslation(source, language, onDelta);
      active.current = request;
      const result = await request.result;
      if (current !== generation.current) return;
      setOutput(result);
      setMessage("翻译完成");
    } catch (e) {
      if (current !== generation.current) return;
      setError(messageOf(e));
      setMessage("");
    } finally {
      if (current === generation.current) { setBusy(false); active.current = null; }
    }
  }, [stop]);

  useEffect(() => {
    let alive = true;
    const refresh = () => { void getAiServiceConfig().then((value) => { if (alive) setConfig(value); })
      .catch((e) => { if (alive) setError(messageOf(e)); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      imageGeneration.current += 1;
      generation.current += 1;
      void active.current?.cancel().catch(() => undefined);
      active.current = null;
    };
  }, []);

  useEffect(() => {
    if (popup) return;
    let alive = true;
    const refresh = () => { void getShortcutStatus().then((value) => { if (alive) setShortcut(value); })
      .catch((e) => { if (alive) setError(messageOf(e)); }); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, [popup]);

  useEffect(() => {
    if (!popup) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    const receive = async () => {
      try {
        const selection = await getTranslationSelection();
        if (!alive || !selection.id || selection.id <= latestSelection.current) return;
        latestSelection.current = selection.id;
        stop();
        imageGeneration.current += 1; setImage(""); setImageLoading(false);
        setText(selection.text);
        setTarget("zh");
        setOutput("");
        setError("");
        setMessage(selection.message);
        // Only the opted-in shortcut or an explicit floating-bar action supplies this selection.
        if (selection.text) void translate(selection.text, "zh", undefined, selection.dictionary);
      } catch (e) { if (alive) setError(messageOf(e)); }
    };
    void listen("translation-selection", receive).then((dispose) => {
      if (!alive) { dispose(); return; }
      unlisten = dispose;
      void receive();
    }).catch((e) => { if (alive) setError(messageOf(e)); });
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) { stop(); void getCurrentWindow().close().catch((e) => setError(messageOf(e))); }
    };
    window.addEventListener("keydown", escape);
    return () => { alive = false; unlisten?.(); window.removeEventListener("keydown", escape); };
  }, [popup, stop, translate]);

  const copy = async (plain = false) => {
    try { await navigator.clipboard.writeText(plain && outputRef.current ? renderedTranslationText(outputRef.current) : output); setCopied(plain ? "plain" : "source"); }
    catch { setError("复制失败，请手动选择译文复制"); }
  };

  const toggleShortcut = async () => {
    setChangingShortcut(true);
    setError("");
    try { setShortcut(await setShortcutEnabled(!shortcut?.enabled)); }
    catch (e) { setError(messageOf(e)); }
    finally { setChangingShortcut(false); }
  };

  const togglePin = async () => {
    try { await getCurrentWindow().setAlwaysOnTop(!pinned); setPinned(!pinned); }
    catch (e) { setError(messageOf(e)); }
  };

  const clear = () => {
    setSelection(null); setLookupSelection(null); setShowSource(false); setImageViewer(false);
    stop(); imageGeneration.current += 1;
    setText(""); setImage(""); setImageLoading(false); setOutput(""); setError(""); setMessage(""); setCopied(false);
    if (fileInput.current) fileInput.current.value = "";
  };
  const selectImage = async (file: File) => {
    stop();
    const current = ++imageGeneration.current;
    setImageLoading(true); setError(""); setOutput(""); setCopied(false);
    try {
      const data = await readTranslationImage(file);
      if (current !== imageGeneration.current) return;
      setImage(data); setText(""); setMessage("截图已准备好，点击翻译后才会发送");
    } catch (e) { if (current === imageGeneration.current) setError(messageOf(e)); }
    finally { if (current === imageGeneration.current) setImageLoading(false); }
  };
  const pasteFromClipboard = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (!value.trim()) {
        setMessage("剪贴板暂无可粘贴的文本");
        return;
      }
      stop();
      setSelection(null);
      imageGeneration.current += 1;
      setImage("");
      setImageLoading(false);
      setText(value);
      setOutput("");
      setError("");
      setCopied(false);
      setMessage("已从剪贴板粘贴文本");
    } catch {
      setError("无法读取剪贴板，请直接按 ⌘V 粘贴");
    }
  };

  const swapTranslationToSource = () => {
    if (!output.trim() || busy) return;
    stop();
    setSelection(null);
    setShowSource(false);
    imageGeneration.current += 1;
    setImage("");
    setImageLoading(false);
    setText(output);
    setTarget((current) => (current === "zh" ? "en" : "zh"));
    setOutput("");
    setError("");
    setCopied(false);
    setMessage("已将译文填入原文并切换目标语言");
  };

  const run = () => { if (!imageLoading) void translate(text, target, image || undefined); };
  const serviceBadge = (
    <div className="translation-service studio-service-pill">
      <span className="translation-service-status" aria-hidden="true" />
      <span>{config?.configured
        ? `${config.displayName} · ${config.provider === "kimi" && config.model === "kimi-k3" ? "kimi-k2.6（快速翻译）" : config.model}`
        : "使用设置中的 AI 服务"}</span>
      {!popup && <Link to="/settings">{config?.configured ? "更换" : "配置 API"}</Link>}
    </div>
  );
  return (
    <section className={`translation-page${popup ? " translation-popup" : ""}`} onPaste={(event) => {
      const file = Array.from(event.clipboardData.items).find((item) => item.type.startsWith("image/"))?.getAsFile();
      if (file) { event.preventDefault(); void selectImage(file); }
    }}>
      {popup ? (
        <>
          <header className="translation-header">
            <h1><Languages aria-hidden="true" size={20} />翻译</h1>
            <div className="translation-actions">
              <button className="icon-button" aria-label="固定窗口" aria-pressed={pinned} onClick={() => void togglePin()}><Pin size={17} /></button>
              <button className="icon-button" aria-label="关闭翻译" onClick={() => { stop(); void getCurrentWindow().close().catch((e) => setError(messageOf(e))); }}><X size={19} /></button>
            </div>
          </header>
          <div className="translation-commandbar">
            {serviceBadge}
            <div className="translation-input-actions">
              <button className="button-secondary" onClick={() => fileInput.current?.click()}><ImageUp size={14} />上传截图</button>
              <button className="translation-clear-button" aria-label="一键清空" onClick={clear} disabled={!text && !image && !output && !error && !imageLoading && !busy}><Trash2 size={14} />清空</button>
            </div>
          </div>
        </>
      ) : (
        <header className="language-studio-header">
          <div className="language-studio-left">
            <Link className="formula-back-link" to="/tools"><ArrowLeft aria-hidden="true" size={14} />返回工具箱</Link>
            <TranslationNav />
          </div>
          <div className="language-studio-right">
            {serviceBadge}
            <button className="button-secondary studio-popup-btn" onClick={() => void openTranslationPopup().catch((e) => setError(messageOf(e)))}>打开浮窗</button>
          </div>
        </header>
      )}

      <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp,image/bmp" aria-label="上传翻译截图"
        onChange={(event) => { const file = event.target.files?.[0]; if (file) void selectImage(file); event.target.value = ""; }} />

      {config && !config.configured && <p role="alert" className="translation-error">请先在方寸「设置 → AI 服务」中配置 API。</p>}

      {imageLoading && <p className="translation-paste-hint">正在读取截图…</p>}
      {image && <p className="translation-privacy">截图翻译使用当前配置的 {config?.configured ? `${config.displayName} · ${config.model}` : "AI 模型"}；只发送当前图片和已保存的翻译背景，不保留图片历史。当前模型需支持图片输入。</p>}

      {!image && target === "zh" && isChineseOnly(text) && <div className="translation-language-hint"><span>原文是中文，是否要翻译成英文？</span><button className="dictionary-clear" onClick={() => { stop(); setTarget("en"); setOutput(""); setMessage(""); }}>切换为 English</button></div>}
      <div className="translation-studio-card">
        <div className="translation-workspace" onMouseUp={() => {
          const selected = window.getSelection();
          const value = selected?.toString().trim() ?? "";
          if (!popup && value && value.length <= 120) setSelection({ term: value, context: (selected?.anchorNode?.parentElement?.closest("p,li")?.textContent ?? text).slice(0, 2000) });
        }}>
          <section className="translation-panel">
            <header>
              <div className="translation-panel-title">
                <label htmlFor="translation-source">原文</label>
                <span className="translation-lang-pill">自动识别</span>
              </div>
              <div className="translation-panel-header-tools">
                <button type="button" className="translation-mini-action" onClick={() => void pasteFromClipboard()} title="从剪贴板粘贴文本">
                  <ClipboardPaste aria-hidden="true" size={13} />粘贴
                </button>
                {!popup && (
                  <>
                    <button type="button" className="translation-mini-action" onClick={() => fileInput.current?.click()} title="上传或按 ⌘V 粘贴截图">
                      <ImageUp aria-hidden="true" size={13} />截图
                    </button>
                    <button type="button" className="translation-mini-action" aria-label="一键清空" onClick={clear} disabled={!text && !image && !output && !error && !imageLoading && !busy}>
                      <Trash2 aria-hidden="true" size={13} />清空
                    </button>
                  </>
                )}
              </div>
            </header>
            {image ? <div className="translation-image-preview"><button className="translation-image-open" aria-label="放大核对截图" onClick={() => setImageViewer(true)}><img src={image} alt="待翻译截图" /></button><div className="translation-copy-actions"><button className="button-secondary" onClick={() => setImageViewer(true)}>放大核对</button><button className="dictionary-clear" onClick={clear}>移除截图，改用文本</button></div></div> : <textarea id="translation-source" value={text} placeholder="输入或粘贴英文、中文，也可直接按 ⌘V 粘贴论文截图…" spellCheck={false}
              onSelect={(event) => { const input = event.currentTarget; const value = input.value.slice(input.selectionStart, input.selectionEnd).trim(); if (!popup && value && value.length <= 120) setSelection({ term: value, context: input.value.slice(Math.max(0, input.selectionStart - 800), input.selectionEnd + 800).slice(0, 2000) }); }}
              onChange={(event) => { stop(); setSelection(null); imageGeneration.current += 1; setImageLoading(false); setText(event.target.value); setOutput(""); setMessage(""); setError(""); setCopied(false); }}
              onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); run(); } }} />}
            <footer className="translation-source-footer">
              <div className="translation-source-meta">
                <span>{[...text].length} / 8000</span>
                <span role="status" className="translation-status-text">{message}</span>
                {busy && <span className="translation-elapsed" aria-label="已等待时间">{elapsed} 秒</span>}
              </div>
              <div className="translation-run-right">
                {!busy && <span className="translation-run-shortcut" aria-hidden="true"><kbd>⌘</kbd><kbd>↵</kbd></span>}
                {busy ? (
                  <button className="button-secondary" onClick={() => { stop(); setMessage("已停止，当前译文可能不完整"); }}>
                    <Square aria-hidden="true" size={13} />停止
                  </button>
                ) : (
                  <button
                    className="button-primary translation-submit-btn"
                    disabled={imageLoading || (!text.trim() && !image) || [...text].length > 8000 || config?.configured === false}
                    onClick={run}
                  >
                    <Languages aria-hidden="true" size={15} />{output ? "重新翻译" : "翻译"}
                  </button>
                )}
              </div>
            </footer>
          </section>
          <section className="translation-panel">
            <header>
              <div className="translation-panel-title">
                <label htmlFor="translation-target">译文</label>
                <select id="translation-target" value={target}
                  onChange={(event) => { stop(); setTarget(event.target.value as TranslationTarget); setOutput(""); setMessage(""); setCopied(false); }}>
                  <option value="zh">简体中文</option><option value="en">English</option>
                </select>
              </div>
              <div className="translation-panel-header-tools">
                <button type="button" className="translation-mini-action" disabled={!output || busy} onClick={swapTranslationToSource} title="将译文填入原文并切换目标语言">
                  <ArrowLeftRight aria-hidden="true" size={13} />填入原文
                </button>
              </div>
            </header>
            <div className={`translation-output${!output ? " empty" : ""}`} aria-label="翻译结果" aria-busy={busy}>
              <div ref={outputRef} hidden={showSource}>{output ? <TranslationResult text={output} busy={busy} dictionary={dictionaryResult} /> : <div className="translation-empty-output"><span className="translation-empty-badge" aria-hidden="true"><Languages size={22} strokeWidth={1.55} /></span><span>{busy ? "正在等待译文…" : "译文会显示在这里"}</span><small>{busy ? "已连接翻译服务，内容将逐字出现" : "保留段落、公式与引用编号"}</small></div>}</div>
              {showSource && <pre className="translation-source-view">{output || "暂无译文源码"}</pre>}
            </div>
            <footer>
              <span>{busy ? "流式生成中" : "选中任意词句可快速查词"}</span>
              <div className="translation-copy-actions">
                <button className="dictionary-clear" aria-pressed={showSource} onClick={() => setShowSource(!showSource)}>{showSource ? "显示译文" : "核对源码"}</button>
                <button className="button-secondary" disabled={!output} onClick={() => void copy(true)}>{copied === "plain" ? "纯文本已复制" : "复制纯文本"}</button>
                <button className="button-secondary" disabled={!output} onClick={() => void copy()}><Copy aria-hidden="true" size={14} />{copied === "source" ? "已复制" : "复制源码"}</button>
              </div>
            </footer>
          </section>
        </div>

        <details className="translation-background">
          <summary>
            <span className="translation-bg-summary-title">
              <SlidersHorizontal aria-hidden="true" size={13} />
              <span>翻译背景 · 论文阅读</span>
              <small aria-hidden="true">{background.trim() ? "已启用领域术语" : "未设置"}</small>
            </span>
            <ChevronDown aria-hidden="true" size={15} className="translation-bg-chevron" />
          </summary>
          <label htmlFor="translation-background">你的学习领域与术语偏好</label>
          <textarea id="translation-background" value={background} disabled={savingBackground}
            placeholder="例如：机器人论文阅读，保留 VLA 等缩写。留空则不附加领域背景。"
            onChange={(event) => { setBackground(event.target.value); backgroundDirty.current = true; setBackgroundMessage("尚未保存，翻译仍使用已保存的背景"); }} />
          <div className="translation-background-actions"><span>{[...background].length} / 2000 字</span>
            <button className="button-secondary" disabled={savingBackground || background === savedBackground || [...background].length > 2000}
              onClick={() => void saveBackground()}>{savingBackground ? "保存中…" : "保存背景"}</button></div>
          <p>背景保存在本机；翻译时会和所选文本一起发送给你的 API 服务商。仅用于术语理解，不自动添加讲解。</p>
          {backgroundMessage && <p role="status">{backgroundMessage}</p>}
        </details>
      </div>
      {selection && <div className="translation-selection-actions"><span>已选择：{selection.term}</span><button className="button-secondary" onClick={() => setLookupSelection(selection)}>查词与收藏</button><button className="dictionary-clear" onClick={() => setSelection(null)}>取消选择</button></div>}
      {lookupSelection && <aside className="translation-lookup-drawer" aria-label="阅读查词" onKeyDown={(event) => { if (event.key === "Escape" && !(event.target as HTMLElement).closest("dialog")) { event.stopPropagation(); setLookupSelection(null); } }}><header><strong>阅读查词</strong><button ref={lookupCloseRef} className="icon-button" aria-label="关闭查词侧栏" onClick={() => setLookupSelection(null)}><X size={18} /></button></header><DictionaryPage key={`${lookupSelection.term}-${lookupSelection.context}`} embedded initialTerm={lookupSelection.term} initialContext={lookupSelection.context} /></aside>}
      {imageViewer && image && <TranslationImageViewer src={image} onClose={() => setImageViewer(false)} />}
      {error && <p className="translation-error" role="alert">{error}</p>}

      {!popup && <aside className="translation-shortcut">
        <div className="translation-shortcut-grid">
          <section className="translation-shortcut-row">
            <div><h3>划词浮条</h3><p>点击后才发送给 API；仅本次运行启用。</p></div>
            <button className="button-secondary" role="switch" aria-label="启用划词浮条" aria-checked={barEnabled}
              disabled={!shortcut?.supported || changingBar} onClick={async () => {
                setChangingBar(true); setError("");
                try { setBarEnabled(await invoke<boolean>("set_selection_bar_enabled", { enabled: !barEnabled })); }
                catch (e) { setError(messageOf(e)); } finally { setChangingBar(false); }
              }}>{barEnabled ? "已启用" : "启用浮条"}</button>
          </section>
          <section className="translation-shortcut-row">
            <div><h3>划词翻译 <kbd>⌘⇧T</kbd></h3><p>其他应用选中文字按快捷键打开浮窗翻译。</p></div>
            <button className="button-secondary" role="switch" aria-label={shortcut?.enabled ? "关闭划词快捷键" : "开启划词快捷键"} aria-checked={shortcut?.enabled ?? false}
              disabled={!shortcut?.supported || changingShortcut} onClick={() => void toggleShortcut()}>
              {shortcut?.enabled ? "关闭快捷键" : "开启快捷键"}
            </button>
          </section>
        </div>
        {shortcut?.supported && !shortcut.accessibilityGranted && <div className="translation-permission">
          <span>取词需要 macOS 辅助功能权限。不支持取词的应用可手动粘贴。</span>
          <button className="button-secondary" onClick={() => void requestAccessibility().then(() => getShortcutStatus()).then(setShortcut).catch((e) => setError(messageOf(e)))}>申请辅助功能权限</button>
        </div>}
        {shortcut && !shortcut.supported && <p className="translation-permission">当前平台仅支持手动输入翻译，系统划词暂仅支持 macOS。</p>}
      </aside>}
      <div className="translation-notes">
        <p className="translation-privacy">仅主动翻译时发送文本给已配置的 API 服务商，不保存翻译历史；PDF 复杂公式建议使用「公式识别」。</p>
      </div>
    </section>
  );
}
