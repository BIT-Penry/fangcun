import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isWindows } from "../../shared/platform";
import { shortcut } from "../../shared/shortcut";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Bookmark,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Languages,
  Maximize2,
  MoveDiagonal2,
  Pin,
  PinOff,
  Volume2,
  WrapText,
  X,
  Zap,
} from "lucide-react";
import {
  APPLE_DOWNLOAD_INCOMPLETE_ERROR,
  APPLE_UNSUPPORTED_ERROR,
  UNSUPPORTED_APPLE_TRANSLATION_STATUS,
  appleStatusFromAvailability,
  getAppleTranslationStatus,
  isAppleDownloadRequiredError,
  prepareAppleTranslation,
  type AppleTranslationStatus,
} from "./appleTranslation";
import { saveSelectionVocabulary, startTranslation } from "./translationService";
import { TranslationResult } from "./TranslationResult";
import { isDictionaryCandidate, renderedTranslationText, unwrapPdfText } from "./translationText";
import { cacheDictionaryResult, dictionaryCacheKey, readResultCache, speakTerm, splitPhonetics } from "./dictionaryShared";
import "./selectionBar.css";

interface SelectionBarResetPayload {
  pinned?: boolean;
  instant?: boolean;
  unwrapPdf?: boolean;
  engine?: "ai" | "fast";
  error?: string;
}

export function SelectionBar() {
  const [errorState, setErrorState] = useState<{ message: string; fast?: boolean }>({ message: "" });
  const error = errorState.message;
  const fastError = Boolean(errorState.fast);
  const setError = (message: string, fast = false) => {
    setErrorState({ message, fast: Boolean(message) && fast });
  };
  const [busy, setBusy] = useState(false);
  const [rawSource, setRawSource] = useState("");
  const [output, setOutput] = useState("");
  const [dictionary, setDictionary] = useState(false);
  const [target, setTarget] = useState<"zh" | "en">("zh");
  const [engine, setEngine] = useState<"ai" | "fast">("ai");
  const [pinned, setPinned] = useState(false);
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [unwrapPdf, setUnwrapPdf] = useState(true);
  const [showSourcePreview, setShowSourcePreview] = useState(false);
  const [selectionPending, setSelectionPending] = useState(false);
  const [copied, setCopied] = useState<false | "plain" | "source">(false);
  const [savedWord, setSavedWord] = useState("");
  const [savingWord, setSavingWord] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [pillShownCount, setPillShownCount] = useState(0);
  const [appleStatus, setAppleStatus] = useState<AppleTranslationStatus>(UNSUPPORTED_APPLE_TRANSLATION_STATUS);
  const [preparingApple, setPreparingApple] = useState(false);

  const revision = useRef(0);
  const request = useRef<ReturnType<typeof startTranslation> | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const autoTranslateRef = useRef(false);
  const targetRef = useRef<"zh" | "en">("zh");
  const engineRef = useRef<"ai" | "fast">("ai");
  const unwrapPdfRef = useRef(true);
  const dictionaryRef = useRef(false);
  dictionaryRef.current = dictionary;
  const preparingAppleRef = useRef(false);
  const appleStatusRequest = useRef(0);
  const mountedRef = useRef(true);

  const refreshAppleStatus = (lang: "zh" | "en") => {
    const seq = ++appleStatusRequest.current;
    void getAppleTranslationStatus(lang).then((status) => {
      if (mountedRef.current && seq === appleStatusRequest.current && targetRef.current === lang) {
        setAppleStatus(status);
      }
    });
  };

  const displaySource = useMemo(
    () => (rawSource ? (unwrapPdf ? unwrapPdfText(rawSource) : rawSource) : ""),
    [rawSource, unwrapPdf],
  );
  const hasMultiline = rawSource.includes("\n");
  const expanded = Boolean(rawSource || error);

  const reset = ({
    keepPinned = false,
    keepAutoTranslate = false,
    keepTarget = false,
    keepUnwrap = true,
  } = {}) => {
    revision.current++;
    void request.current?.cancel().catch(() => {});
    request.current = null;
    setRawSource("");
    setOutput("");
    setError("");
    setBusy(false);
    setCopied(false);
    setSavedWord("");
    setSavingWord(false);
    setFromCache(false);
    setShowSourcePreview(false);
    setSelectionPending(false);
    setPinned(keepPinned);
    if (!keepAutoTranslate) {
      autoTranslateRef.current = false;
      setAutoTranslate(false);
    }
    if (!keepTarget) {
      targetRef.current = "zh";
      setTarget("zh");
    }
    if (!keepUnwrap) {
      unwrapPdfRef.current = true;
      setUnwrapPdf(true);
    }
  };

  const runTranslation = async (
    text: string,
    mode: "translate" | "dictionary",
    language: "zh" | "en",
    version: number,
    activeEngine: "ai" | "fast" = engineRef.current,
  ) => {
    setSelectionPending(false);
    setDictionary(mode === "dictionary");
    setOutput("");
    setError("");
    setCopied(false);
    setSavedWord("");
    setSavingWord(false);
    setFromCache(false);

    const cacheKey = mode === "dictionary" ? dictionaryCacheKey(text, "", activeEngine) : null;
    if (cacheKey) {
      const cached = readResultCache().get(cacheKey);
      if (cached) {
        if (version === revision.current) {
          setOutput(cached);
          setFromCache(true);
          setBusy(false);
          request.current = null;
        }
        return;
      }
    }

    setBusy(true);
    try {
      const onDelta = (delta: string) => {
        if (version === revision.current) setOutput((value) => value + delta);
      };
      const active = activeEngine === "fast"
        ? startTranslation(
          text,
          mode === "dictionary" ? "zh" : language,
          onDelta,
          undefined,
          mode === "dictionary" ? "" : undefined,
          "fast",
        )
        : startTranslation(
          text,
          mode === "dictionary" ? "zh" : language,
          onDelta,
          undefined,
          mode === "dictionary" ? "" : undefined,
        );
      request.current = active;
      const result = await active.result;
      if (version === revision.current) {
        setOutput(result);
        if (cacheKey) cacheDictionaryResult(cacheKey, result);
      }
    } catch (e) {
      if (version === revision.current) {
        if (mode === "dictionary") setOutput("");
        setError(String(e), activeEngine === "fast");
      }
    } finally {
      if (version === revision.current) {
        setBusy(false);
        request.current = null;
      }
    }
  };

  const estimateHeight = (text: string, mode: "translate" | "dictionary") =>
    mode === "dictionary"
      ? Math.min(520, Math.max(230, 230 + Math.ceil(text.length / 80) * 24))
      : Math.min(480, Math.max(210, 190 + Math.ceil(text.length / 90) * 26));

  const loadPinnedSelection = async (instant = false) => {
    reset({ keepPinned: true, keepAutoTranslate: true, keepTarget: true, keepUnwrap: true });
    const version = revision.current;
    setDictionary(false);
    try {
      const raw = await invoke<string>("selection_bar_action", { action: "translate" });
      if (version !== revision.current) return;
      setRawSource(raw);
      const processed = unwrapPdfRef.current ? unwrapPdfText(raw) : raw;
      if (autoTranslateRef.current || instant) {
        const mode = isDictionaryCandidate(processed) ? "dictionary" : "translate";
        void runTranslation(processed, mode, targetRef.current, version);
      } else {
        setSelectionPending(true);
      }
    } catch (e) {
      if (version === revision.current) setError(String(e));
    }
  };

  const runInstantSelection = async () => {
    reset({ keepPinned: false, keepAutoTranslate: false, keepTarget: true, keepUnwrap: true });
    const version = revision.current;
    try {
      const raw = await invoke<string>("selection_bar_action", { action: "auto" });
      if (version !== revision.current) return;
      setRawSource(raw);
      const processed = unwrapPdfRef.current ? unwrapPdfText(raw) : raw;
      const mode = isDictionaryCandidate(processed) ? "dictionary" : "translate";
      void invoke("selection_bar_resize", { height: estimateHeight(processed, mode) }).catch(() => {});
      await runTranslation(processed, mode, targetRef.current, version);
    } catch (e) {
      if (version === revision.current) setError(String(e));
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    document.documentElement.classList.add("selection-bar-html");
    let disposed = false;
    let receivedEvent = false;
    let unlisten: (() => void) | undefined;
    const applyPayload = (rawPayload: boolean | SelectionBarResetPayload) => {
      refreshAppleStatus(targetRef.current);
      const payload: SelectionBarResetPayload =
        typeof rawPayload === "boolean"
          ? { pinned: rawPayload, instant: false }
          : (rawPayload ?? {});
      if (typeof payload.unwrapPdf === "boolean") {
        unwrapPdfRef.current = payload.unwrapPdf;
        setUnwrapPdf(payload.unwrapPdf);
      }
      if (payload.engine === "fast" || payload.engine === "ai") {
        engineRef.current = payload.engine;
        setEngine(payload.engine);
      }
      if (payload.error) {
        reset({ keepPinned: Boolean(payload.pinned), keepAutoTranslate: Boolean(payload.pinned), keepTarget: true, keepUnwrap: true });
        setError(payload.error);
        return;
      }
      if (payload.pinned) void loadPinnedSelection(Boolean(payload.instant));
      else if (payload.instant) void runInstantSelection();
      else {
        reset({ keepUnwrap: true });
        setPillShownCount((count) => count + 1);
      }
    };

    void listen<boolean | SelectionBarResetPayload>("selection-bar-reset", (event) => {
      receivedEvent = true;
      applyPayload(event.payload);
    })
      .then((off) => {
        if (disposed) {
          off();
          return;
        }
        unlisten = off;
        if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
          void invoke<SelectionBarResetPayload | null>("get_selection_bar_state")
            .then((initial) => {
              if (!disposed && !receivedEvent && initial) applyPayload(initial);
            })
            .catch(() => {});
        }
      })
      .catch((e) => setError(String(e)));

    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (preparingAppleRef.current) return;
        reset();
        void invoke("selection_bar_action", { action: "dismiss" });
      }
    };
    window.addEventListener("keydown", escape);
    return () => {
      mountedRef.current = false;
      preparingAppleRef.current = false;
      document.documentElement.classList.remove("selection-bar-html");
      disposed = true;
      unlisten?.();
      revision.current++;
      void request.current?.cancel().catch(() => {});
      window.removeEventListener("keydown", escape);
    };
  }, []);

  useEffect(() => {
    refreshAppleStatus(target);
    const onFocus = () => refreshAppleStatus(targetRef.current);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [target]);

  useEffect(() => {
    if (expanded || pinned || hovered || preparingApple || pillShownCount === 0) return;
    const timer = window.setTimeout(() => {
      reset();
      void invoke("selection_bar_action", { action: "dismiss" }).catch(() => {});
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [expanded, hovered, pillShownCount, pinned, preparingApple]);

  const runPastedText = async (pasted: string, mode: "translate" | "dictionary" | "auto") => {
    const clean = pasted.trim();
    if (!clean) {
      setError(`剪贴板暂无可翻译的文本，请先在网页或 PDF 中按 ${shortcut("C")} 复制。`);
      return;
    }
    reset({ keepPinned: pinned, keepAutoTranslate: pinned, keepTarget: true, keepUnwrap: true });
    const version = revision.current;
    setRawSource(clean);
    const processed = unwrapPdfRef.current ? unwrapPdfText(clean) : clean;
    const resolvedMode = mode === "auto" ? (isDictionaryCandidate(processed) ? "dictionary" : "translate") : mode;
    if (!pinned) {
      void invoke("selection_bar_resize", { height: estimateHeight(processed, resolvedMode) }).catch(() => {});
    }
    await runTranslation(processed, resolvedMode, targetRef.current, version);
  };

  const pasteClipboardAndRun = async (mode: "translate" | "dictionary") => {
    try {
      const pasted = await navigator.clipboard.readText();
      await runPastedText(pasted, mode);
    } catch {
      setError(`无法读取剪贴板，请直接在此卡片内按 ${shortcut("V")} 粘贴。`);
    }
  };

  const action = async (nextAction: "translate" | "dictionary" | "dismiss" | "open_studio") => {
    if (nextAction === "dismiss") {
      reset();
      await invoke("selection_bar_action", { action: nextAction });
      return;
    }
    if (nextAction === "open_studio") {
      try {
        await invoke("selection_bar_action", { action: "open_studio" });
        if (!pinned) reset();
      } catch (e) {
        setError(String(e));
      }
      return;
    }
    reset({ keepPinned: pinned, keepAutoTranslate: pinned, keepTarget: pinned, keepUnwrap: true });
    const version = revision.current;
    setDictionary(nextAction === "dictionary");
    try {
      const raw = await invoke<string>("selection_bar_action", { action: nextAction });
      if (version !== revision.current) return;
      setRawSource(raw);
      const processed = unwrapPdfRef.current ? unwrapPdfText(raw) : raw;
      if (!pinned) {
        void invoke("selection_bar_resize", { height: estimateHeight(processed, nextAction) });
      }
      await runTranslation(processed, nextAction, targetRef.current, version);
    } catch (e) {
      if (version === revision.current) setError(String(e));
    }
  };

  const changeTarget = async (language: "zh" | "en") => {
    targetRef.current = language;
    setTarget(language);
    setOutput("");
    setError("");
    setSelectionPending(false);
    if (!displaySource || dictionary) return;
    revision.current++;
    const version = revision.current;
    void request.current?.cancel().catch(() => {});
    await runTranslation(displaySource, "translate", language, version);
  };

  const switchEngine = (nextEngine: "ai" | "fast") => {
    if (nextEngine === engineRef.current && !error) return;
    engineRef.current = nextEngine;
    setEngine(nextEngine);
    setError("");
    void invoke("set_selection_bar_engine", { engine: nextEngine }).catch(() => {
      if (engineRef.current === nextEngine) setError("本次已切换，未能保存下次划词的引擎设置");
    });
    if (!displaySource || selectionPending) return;
    revision.current++;
    const version = revision.current;
    void request.current?.cancel().catch(() => {});
    void runTranslation(displaySource, dictionary ? "dictionary" : "translate", targetRef.current, version, nextEngine);
  };

  const downloadAppleLanguagePack = async () => {
    if (preparingAppleRef.current) return;
    const lang = targetRef.current;
    const version = revision.current;
    const textToTranslate = displaySource;
    preparingAppleRef.current = true;
    setPreparingApple(true);
    try {
      const status = await prepareAppleTranslation(lang);
      if (!mountedRef.current) return;
      if (targetRef.current === lang) {
        appleStatusRequest.current++;
        setAppleStatus(appleStatusFromAvailability(status));
      }
      if (status === "installed") {
        if (version === revision.current) {
          setError("");
          if (textToTranslate && !dictionaryRef.current && engineRef.current === "fast" && !selectionPending) {
            void runTranslation(textToTranslate, "translate", lang, version, "fast");
          }
        }
      } else if (version === revision.current) {
        setError(
          status === "supported" ? APPLE_DOWNLOAD_INCOMPLETE_ERROR : APPLE_UNSUPPORTED_ERROR,
          true,
        );
      }
    } catch (e) {
      if (mountedRef.current && version === revision.current) {
        setError(String(e), true);
      }
    } finally {
      preparingAppleRef.current = false;
      if (mountedRef.current) setPreparingApple(false);
    }
  };

  const toggleUnwrapPdf = () => {
    const next = !unwrapPdf;
    unwrapPdfRef.current = next;
    setUnwrapPdf(next);
    if (!rawSource || selectionPending) return;
    revision.current++;
    const version = revision.current;
    void request.current?.cancel().catch(() => {});
    const processed = next ? unwrapPdfText(rawSource) : rawSource;
    void runTranslation(processed, dictionary ? "dictionary" : "translate", targetRef.current, version);
  };

  const togglePinned = async () => {
    try {
      const next = await invoke<boolean>("set_selection_bar_pinned", { pinned: !pinned });
      setPinned(next);
      if (!next) {
        autoTranslateRef.current = false;
        setAutoTranslate(false);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const toggleAutoTranslate = () => {
    const next = !autoTranslate;
    autoTranslateRef.current = next;
    setAutoTranslate(next);
  };

  const saveToVocabulary = async () => {
    if (!displaySource || !output || savingWord || savedWord) return;
    const version = revision.current;
    setSavingWord(true);
    setError("");
    try {
      const added = await saveSelectionVocabulary(displaySource, output);
      if (revision.current === version) setSavedWord(added ? "已收藏" : "已收录");
    } catch (e) {
      if (revision.current === version) setError(String(e));
    } finally {
      if (revision.current === version) setSavingWord(false);
    }
  };

  const copyResult = async (plain: boolean) => {
    try {
      const textToCopy = plain && resultRef.current ? renderedTranslationText(resultRef.current) : output;
      await navigator.clipboard.writeText(textToCopy);
      setCopied(plain ? "plain" : "source");
    } catch {
      setError("复制失败");
    }
  };

  const startDragging = () => {
    void getCurrentWindow().startDragging().catch((e) => setError(`无法移动浮窗：${String(e)}`));
  };
  const startResizing = () => {
    void getCurrentWindow().startResizeDragging("SouthEast").catch((e) => setError(`无法调整浮窗大小：${String(e)}`));
  };

  const parsedDictionary = useMemo(
    () => (dictionary ? splitPhonetics(output) : { phonetics: "", body: output }),
    [dictionary, output],
  );
  const showAppleDownload = Boolean(
    rawSource && !dictionary && engine === "fast" && !busy && !selectionPending && (
      isAppleDownloadRequiredError(error) || (fastError && appleStatus.status === "supported")
    ),
  );
  const showAiRecovery = Boolean(
    rawSource && engine === "fast" && fastError && !busy && !selectionPending,
  );

  return (
    <section
      className={`selection-shell${expanded ? " expanded" : " collapsed"}`}
      aria-label="划词操作"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPaste={(event) => {
        if (!expanded) return;
        const pasted = event.clipboardData.getData("text/plain");
        if (pasted.trim()) {
          event.preventDefault();
          void runPastedText(pasted, "auto");
        }
      }}
    >
      <div className="selection-bar">
        <div className="selection-mode-group">
          <button
            type="button"
            className={`selection-mode-btn translate-btn${expanded && !dictionary ? " is-active" : ""}`}
            title="翻译所选文字"
            aria-label="翻译"
            disabled={busy || preparingApple}
            onClick={() => void action("translate")}
          >
            <Languages aria-hidden="true" size={14} />
            <span>译</span>
          </button>
          {!expanded && <span className="selection-pill-divider" aria-hidden="true" />}
          <button
            type="button"
            className={`selection-mode-btn dict-btn${expanded && dictionary ? " is-active" : ""}`}
            title="查询单词或短语释义"
            aria-label="查词"
            disabled={busy || preparingApple}
            onClick={() => void action("dictionary")}
          >
            <BookOpen aria-hidden="true" size={14} />
            <span>词</span>
          </button>
        </div>

        {expanded && (
          <span
            className="selection-drag-region"
            title="按住拖动浮窗"
            onMouseDown={(event) => {
              if (event.button === 0) startDragging();
            }}
          >
            {dictionary
              ? fromCache ? "词典 · 秒开缓存" : engine === "fast" ? "词典 · 极速" : "词典释义"
              : engine === "fast"
                ? appleStatus.available ? "系统离线" : "极速秒译"
                : hasMultiline && unwrapPdf
                  ? "PDF 断行已合并"
                  : `译为 ${target === "en" ? "English" : "简体中文"}`}
          </span>
        )}

        <div className="selection-bar-tools">
          {expanded && hasMultiline && (
            <button
              type="button"
              className={`selection-icon-btn${unwrapPdf ? " is-active" : ""}`}
              title={unwrapPdf ? "已自动合并 PDF 断行，点击恢复原始换行" : "点击合并 PDF 断行与连字符"}
              aria-label={unwrapPdf ? "关闭合并断行" : "开启合并断行"}
              aria-pressed={unwrapPdf}
              onClick={toggleUnwrapPdf}
            >
              <WrapText aria-hidden="true" size={14} />
            </button>
          )}
          {rawSource && pinned && (
            <button
              type="button"
              className={`selection-icon-btn${autoTranslate ? " is-active" : ""}`}
              title={autoTranslate ? "关闭自动翻译，新选区需手动点击翻译" : engine === "fast" && appleStatus.available ? "开启自动翻译，新选区会自动使用系统离线翻译（查词发给有道）" : `开启自动翻译，新选区会自动发给${engine === "fast" ? "有道" : "已配置的 AI 服务"}`}
              aria-label={autoTranslate ? "关闭自动翻译" : "开启自动翻译"}
              aria-pressed={autoTranslate}
              onClick={toggleAutoTranslate}
            >
              <Zap aria-hidden="true" size={14} />
            </button>
          )}
          {expanded && (
            <button
              type="button"
              className={`selection-icon-btn${pinned ? " is-active" : ""}`}
              title={pinned ? "取消固定，点击别处将收起" : "固定浮窗，对照论文连读不收起"}
              aria-label={pinned ? "取消固定浮窗" : "固定浮窗"}
              aria-pressed={pinned}
              onClick={() => void togglePinned()}
            >
              {pinned ? <PinOff aria-hidden="true" size={14} /> : <Pin aria-hidden="true" size={14} />}
            </button>
          )}
          {expanded && (
            <button
              type="button"
              className="selection-icon-btn"
              title="在双栏大浮窗中打开"
              aria-label="在大浮窗打开"
              onClick={() => void action("open_studio")}
            >
              <Maximize2 aria-hidden="true" size={13} />
            </button>
          )}
          <button
            type="button"
            className="selection-icon-btn"
            title="关闭浮条（Esc）"
            aria-label="关闭浮条"
            onClick={() => void action("dismiss").catch((e) => setError(String(e)))}
          >
            <X aria-hidden="true" size={14} />
          </button>
        </div>
      </div>

      {rawSource && (
        <div className="selection-result">
          {!dictionary ? (
            <div className="selection-subbar">
              <label className="selection-target">
                译为{" "}
                <select
                  aria-label="目标语言"
                  value={target}
                  disabled={busy || preparingApple}
                  onChange={(event) => void changeTarget(event.target.value as "zh" | "en")}
                >
                  <option value="en">English</option>
                  <option value="zh">简体中文</option>
                </select>
              </label>
              <div className="selection-subbar-right">
                <div className="selection-engine-switch" role="group" aria-label="翻译引擎">
                  <button
                    type="button"
                    aria-pressed={engine === "fast"}
                    className={engine === "fast" ? "is-active" : ""}
                    disabled={preparingApple}
                    title={appleStatus.available
                      ? appleStatus.status === "installed"
                        ? "macOS 系统自带离线翻译，不上传原文"
                        : "macOS 系统离线翻译（需先下载语言包）"
                      : "将选中文本发给有道翻译，不附加翻译背景"}
                    onClick={() => switchEngine("fast")}
                  >
                    {appleStatus.available ? "系统" : "有道"}
                  </button>
                  <button
                    type="button"
                    aria-pressed={engine === "ai"}
                    className={engine === "ai" ? "is-active" : ""}
                    title="使用已配置的 AI 模型（支持 LaTeX 公式还原与学术术语）"
                    onClick={() => switchEngine("ai")}
                  >
                    AI
                  </button>
                </div>
                <button
                  type="button"
                  className="selection-source-toggle"
                  onClick={() => setShowSourcePreview((current) => !current)}
                >
                  {showSourcePreview ? <EyeOff aria-hidden="true" size={12} /> : <Eye aria-hidden="true" size={12} />}
                  <span>{showSourcePreview ? "收起原文" : "原文"}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="selection-dict-header">
              <div className="selection-dict-headword">
                <strong className="selection-dict-word" title={displaySource}>{displaySource}</strong>
                <button
                  type="button"
                  className="selection-speak-btn"
                  aria-label="朗读单词"
                  title="朗读发音"
                  onClick={() => speakTerm(displaySource)}
                >
                  <Volume2 aria-hidden="true" size={14} />
                </button>
              </div>
              <div className="selection-dict-actions">
                <div className="selection-engine-switch" role="group" aria-label="翻译引擎">
                  <button
                    type="button"
                    aria-pressed={engine === "fast"}
                    className={engine === "fast" ? "is-active" : ""}
                    title="将单词发给有道词典，不附加原句或翻译背景"
                    onClick={() => switchEngine("fast")}
                  >
                    有道
                  </button>
                  <button
                    type="button"
                    aria-pressed={engine === "ai"}
                    className={engine === "ai" ? "is-active" : ""}
                    title="发送单词和已保存的翻译背景到已配置的 AI 服务"
                    onClick={() => switchEngine("ai")}
                  >
                    AI
                  </button>
                </div>
                {output && !busy && (
                  <button
                    type="button"
                    className={`selection-save-word${savedWord ? " saved" : ""}`}
                    aria-label="收藏到单词本"
                    disabled={savingWord || Boolean(savedWord)}
                    onClick={() => void saveToVocabulary()}
                  >
                    {savedWord ? <Check aria-hidden="true" size={13} /> : <Bookmark aria-hidden="true" size={13} />}
                    <span>{savedWord || (savingWord ? "保存中…" : "收藏生词")}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {!dictionary && showSourcePreview && (
            <p className="selection-source" title={displaySource}>{displaySource}</p>
          )}

          {dictionary && parsedDictionary.phonetics && (
            <div className="selection-phonetics">{parsedDictionary.phonetics}</div>
          )}

          <div ref={resultRef} aria-label="划词结果" aria-busy={busy}>
            {selectionPending ? (
              <div className="selection-pending">
                <strong>已获取新选区</strong>
                <span>点「译」翻译，点「词」查词。</span>
              </div>
            ) : (
              <TranslationResult
                text={dictionary ? parsedDictionary.body : output}
                busy={busy}
                dictionary={dictionary}
              />
            )}
          </div>

          <div className="selection-footer">
            <span className="selection-status" role="status">
              {preparingApple
                ? "正在下载语言包…"
                : busy
                  ? `正在${dictionary ? "查词" : "翻译"}…`
                  : savedWord === "已收录"
                    ? "原词本和释义已保留"
                    : !dictionary && engine === "fast" && appleStatus.status === "installed" && output
                      ? "macOS 系统自带离线翻译，不上传原文"
                      : ""}
            </span>
            {output && (
              <div className="selection-copy-group">
                {!dictionary && (
                  <button
                    type="button"
                    className="selection-copy"
                    onClick={() => void copyResult(true)}
                  >
                    {copied === "plain" ? <Check aria-hidden="true" size={12} /> : <Copy aria-hidden="true" size={12} />}
                    <span>{copied === "plain" ? "纯文本已复制" : "复制译文"}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="selection-copy"
                  onClick={() => void copyResult(false)}
                >
                  {copied === "source" ? <Check aria-hidden="true" size={12} /> : <Copy aria-hidden="true" size={12} />}
                  <span>{copied === "source" ? "已复制" : "复制源码"}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="selection-error-box">
          <div className="selection-error-row">
            <p className="selection-error" role="alert" title={error}>
              {error}
            </p>
            {(showAppleDownload || showAiRecovery) && (
              <div className="selection-error-actions">
                {showAppleDownload && (
                  <button
                    type="button"
                    className="selection-fallback-btn primary selection-error-recovery"
                    disabled={preparingApple}
                    onClick={() => void downloadAppleLanguagePack()}
                  >
                    {preparingApple ? "正在下载语言包…" : "下载系统语言包"}
                  </button>
                )}
                {showAiRecovery && (
                  <button
                    type="button"
                    className={`selection-fallback-btn${showAppleDownload ? "" : " primary"} selection-error-recovery`}
                    disabled={preparingApple}
                    onClick={() => switchEngine("ai")}
                  >
                    改用 AI 精译
                  </button>
                )}
              </div>
            )}
          </div>
          {!rawSource && (
            <div className="selection-fallback-actions">
              {isWindows() && (
                <input
                  className="selection-paste-target"
                  aria-label="手动粘贴选区"
                  placeholder="点此按 Ctrl+V，粘贴后立即翻译或查词"
                  autoComplete="off"
                  onBeforeInput={(event) => event.preventDefault()}
                />
              )}
              <button type="button" className="selection-fallback-btn primary" onClick={() => void pasteClipboardAndRun("translate")}>
                <ClipboardPaste aria-hidden="true" size={13} />
                <span>粘贴并翻译</span>
              </button>
              <button type="button" className="selection-fallback-btn" onClick={() => void pasteClipboardAndRun("dictionary")}>
                <BookOpen aria-hidden="true" size={13} />
                <span>粘贴并查词</span>
              </button>
            </div>
          )}
        </div>
      )}

      {expanded && (
        <button
          type="button"
          className="selection-resize-handle"
          title="拖动调整浮窗大小"
          aria-label="调整浮窗大小"
          onMouseDown={(event) => {
            if (event.button === 0) startResizing();
          }}
        >
          <MoveDiagonal2 aria-hidden="true" size={13} />
        </button>
      )}
    </section>
  );
}
