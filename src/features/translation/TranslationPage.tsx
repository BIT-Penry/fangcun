import { macAppStore } from "../../shared/distribution";
import { confirmAction } from "../../shared/confirmAction";
import { allowDraftNavigation, closeConfirmedPopup, useDraftGuard } from "../../app/useDraftGuard";
import { isWindows } from "../../shared/platform";
import { shortcut as shortcutLabel } from "../../shared/shortcut";
import { FeatureGuide } from "../guide/Guide";
import { tip } from "../guide/tips";
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { AppWindow, ArrowLeft, ArrowLeftRight, BookOpenText, ChevronDown, ClipboardPaste, Copy, Globe, ImageUp, Info, Languages, MousePointer2, Pin, SlidersHorizontal, Square, Trash2, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getAiServiceConfig, type AiServiceConfig } from "../../shared/aiService";
import { TranslationResult } from "./TranslationResult";
import { TranslationImageViewer } from "./TranslationImageViewer";
import { DictionaryPage, TranslationNav } from "./DictionaryPage";
import { EngineSelector } from "./EngineSelector";
import { useUnsavedChanges } from "./useUnsavedChanges";
import { useTranslationBackground } from "./useTranslationBackground";
import "./translation.css";
import { isChineseOnly, renderedTranslationText } from "./translationText";
import { readTranslationImage } from "./translationImage";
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
import {
  getShortcutStatus, getTranslationSelection, openTranslationPopup, requestAccessibility,
  setShortcutEnabled, startTranslation, type ShortcutStatus, type TranslationEngine, type TranslationTarget,
  type TranslationSelection,
  getSelectionBarPreferences, setSelectionBarPreferences, type SelectionBarPreferences, type SelectionTriggerMode,
} from "./translationService";

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

function revealOptions({ currentTarget }: SyntheticEvent<HTMLDetailsElement>) {
  if (currentTarget.open) currentTarget.scrollIntoView?.({ block: "nearest" });
}

type IncomingSelection = { selection: TranslationSelection; prefs: SelectionBarPreferences };
type SourceOrigin = "empty" | "manual" | "selection";

function PopupDraftGuard({ warn }: { warn: (message: string) => void }) {
  useDraftGuard(warn, "translation");
  return null;
}

export function TranslationPage({ popup = false }: { popup?: boolean }) {
  const { hash } = useLocation();
  const [text, setText] = useState("");
  const [activeDirty, setActiveDirty] = useState(false);
  // Keep a text draft separate from the source sent for screenshot translation.
  const [heldText, setHeldText] = useState<{
    text: string; dirty: boolean; origin: SourceOrigin; range: [number, number];
  } | null>(null);
  const sourceDirty = activeDirty || !!heldText?.dirty;
  const [incoming, setIncoming] = useState<IncomingSelection | null>(null);
  const [closing, setClosing] = useState(false);
  const sourceOrigin = useRef<SourceOrigin>("empty");
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const imageButton = useRef<HTMLButtonElement>(null);
  const restoreRange = useRef<[number, number] | null>(null);
  const markInput = (filled: boolean) => {
    sourceOrigin.current = filled ? "manual" : "empty";
    setActiveDirty(filled);
  };
  const [target, setTarget] = useState<TranslationTarget>("zh");
  const [output, setOutput] = useState("");
  const [showSource, setShowSource] = useState(false);
  const [selection, setSelection] = useState<{ term: string; context: string } | null>(null);
  const [lookupSelection, setLookupSelection] = useState<{ term: string; context: string; engine: TranslationEngine } | null>(null);
  const lookupDrawer = useRef<HTMLElement>(null);
  const changeLookup = async (next: typeof lookupSelection) => {
    if (lookupDrawer.current?.querySelector('[data-unsaved="true"]') && !await allowDraftNavigation()) return;
    setLookupSelection(next);
  };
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
  const [errorState, setErrorState] = useState<{ message: string; fast?: boolean }>({ message: "" });
  const error = errorState.message;
  const fastError = Boolean(errorState.fast);
  const setError = useCallback((message: string, fast = false) => {
    setErrorState({ message, fast: Boolean(message) && fast });
  }, []);
  const [copied, setCopied] = useState<false | "plain" | "source">(false);
  const [imageViewer, setImageViewer] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [image, setImage] = useState("");
  const [imageLoading, setImageLoading] = useState(false);
  const sourceGeneration = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const shortcutDetails = useRef<HTMLDetailsElement>(null);
  const [config, setConfig] = useState<AiServiceConfig | null>(null);
  const currentAiName = useRef("AI 精译");
  const [requestService, setRequestService] = useState("");
  const [shortcut, setShortcut] = useState<ShortcutStatus | null>(null);
  const [changingShortcut, setChangingShortcut] = useState(false);
  const [barPrefs, setBarPrefs] = useState<SelectionBarPreferences>({ enabled: false, triggerMode: "pill", unwrapPdf: true });
  const [changingBar, setChangingBar] = useState(false);
  const [dictionaryResult, setDictionaryResult] = useState(false);
  const [appleStatus, setAppleStatus] = useState<AppleTranslationStatus>(UNSUPPORTED_APPLE_TRANSLATION_STATUS);
  const [preparingApple, setPreparingApple] = useState(false);
  const preparingAppleRef = useRef(false);
  const appleAvailableRef = useRef(false);
  appleAvailableRef.current = appleStatus.available;
  const targetRef = useRef<TranslationTarget>(target);
  targetRef.current = target;
  const appleStatusRequest = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      preparingAppleRef.current = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      const seq = ++appleStatusRequest.current;
      void getAppleTranslationStatus(target).then((status) => {
        if (alive && mountedRef.current && seq === appleStatusRequest.current) {
          setAppleStatus(status);
        }
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, [target]);
  const engine: TranslationEngine = barPrefs.engine === "fast" ? "fast" : "ai";
  useEffect(() => {
    if (popup && !(typeof window !== "undefined" && "__TAURI_INTERNALS__" in window)) return;
    let alive = true;
    const refresh = () => {
      void getSelectionBarPreferences()
        .then((prefs) => { if (alive && prefs) setBarPrefs(prefs); })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, [popup]);
  const background = useTranslationBackground();
  const { dirty, saving: savingBackground, saved: savedBackground } = background;
  const backgroundPanel = useRef<HTMLDetailsElement>(null);
  const incomingPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (background.conflict && backgroundPanel.current?.open) {
      backgroundPanel.current.querySelector(".translation-conflict")?.scrollIntoView?.({ block: "end" });
    }
  }, [background.conflict, savedBackground]);
  useEffect(() => {
    if (incoming) incomingPanel.current?.scrollIntoView?.({ block: "nearest" });
  }, [incoming]);
  const active = useRef<ReturnType<typeof startTranslation> | null>(null);
  const generation = useRef(0);
  const latestSelection = useRef(0);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const { requestLeave, leaveDialog } = useUnsavedChanges({
    dirty, sourceDirty, saving: savingBackground, onSave: background.save, label: "翻译背景",
    failureHint: background.conflict ? "其他窗口已经修改背景。请继续编辑，核对两个版本后再保存。" : undefined,
  });
  const confirmingLeave = Boolean(leaveDialog);
  const wasConfirmingLeave = useRef(false);
  useEffect(() => {
    const resume = wasConfirmingLeave.current && !confirmingLeave;
    wasConfirmingLeave.current = confirmingLeave;
    if (closing || confirmingLeave) return;
    if (resume && dirty && backgroundPanel.current?.open) {
      backgroundPanel.current.querySelector("textarea")?.focus();
    } else if (resume && image) {
      imageButton.current?.focus();
    } else if (!image && (resume || restoreRange.current)) {
      sourceInput.current?.focus();
      if (restoreRange.current) sourceInput.current?.setSelectionRange(...restoreRange.current);
      restoreRange.current = null;
    }
  }, [closing, confirmingLeave, dirty, image]);

  const stop = useCallback(() => {
    generation.current += 1;
    const request = active.current;
    active.current = null;
    if (request) void request.cancel().catch((e) => setError(messageOf(e)));
    setBusy(false);
  }, []);

  const translate = useCallback(async (source: string, language: TranslationTarget, activeEngine: TranslationEngine, screenshot?: string, dictionary = false) => {
    stop();
    setRequestService("");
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
    const useFast = !screenshot && activeEngine === "fast";
    const useAppleOffline = useFast && !dictionary && appleAvailableRef.current;
    // A late preference refresh can change the next recipient while this
    // request is streaming. Keep its original service label with the result.
    setRequestService(useAppleOffline ? "系统离线" : useFast ? "有道" : currentAiName.current);
    const current = generation.current;
    setBusy(true);
    setMessage(useAppleOffline ? "正在离线翻译…" : useFast ? "正在极速翻译…" : "正在连接翻译服务…");
    try {
      const onDelta = (delta: string) => {
        if (current !== generation.current) return;
        setOutput((value) => value + delta);
        setMessage("正在翻译…");
      };
      const request = dictionary
        ? (useFast ? startTranslation(source, language, onDelta, undefined, "", "fast") : startTranslation(source, language, onDelta, undefined, ""))
        : screenshot
          ? startTranslation(source, language, onDelta, screenshot)
          : useFast
            ? startTranslation(source, language, onDelta, undefined, undefined, "fast")
            : startTranslation(source, language, onDelta);
      active.current = request;
      const result = await request.result;
      if (current !== generation.current) return;
      setOutput(result);
      if (result.trim()) setActiveDirty(false);
      setMessage("翻译完成");
    } catch (e) {
      if (current !== generation.current) return;
      setError(messageOf(e), useFast);
      setMessage("");
    } finally {
      if (current === generation.current) { setBusy(false); active.current = null; }
    }
  }, [stop]);

  useEffect(() => {
    let alive = true;
    const refresh = () => { void getAiServiceConfig().then((value) => {
      if (!alive) return;
      currentAiName.current = value.configured ? value.displayName : "AI 精译";
      setConfig(value);
    })
      .catch((e) => { if (alive) setError(messageOf(e)); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      sourceGeneration.current += 1;
      generation.current += 1;
      void active.current?.cancel().catch(() => undefined);
      active.current = null;
    };
  }, []);

  useEffect(() => {
    if (popup || macAppStore) return;
    let alive = true;
    const refresh = () => {
      void getShortcutStatus().then((value) => { if (alive) setShortcut(value); })
        .catch((e) => { if (alive) setError(messageOf(e)); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, [popup]);

  useEffect(() => {
    if (popup || !shortcut?.supported || shortcut.accessibilityGranted) return;
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let alive = true;
    const timer = window.setInterval(() => {
      void getShortcutStatus().then((value) => { if (alive) setShortcut(value); }).catch(() => {});
    }, 1800);
    return () => { alive = false; window.clearInterval(timer); };
  }, [popup, shortcut?.accessibilityGranted, shortcut?.supported]);

  const applySelection = useCallback(({ selection, prefs }: IncomingSelection) => {
    setIncoming(null);
    setBarPrefs(prefs);
    stop();
    sourceGeneration.current++;
    sourceOrigin.current = "selection";
    setActiveDirty(false);
    setHeldText(null);
    setImage("");
    setImageLoading(false);
    setImageViewer(false);
    setText(selection.text);
    setTarget("zh");
    setShowSource(false);
    void translate(selection.text, "zh", prefs.engine ?? "ai", undefined, selection.dictionary);
  }, [stop, translate]);

  useEffect(() => {
    if (!popup) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    const receive = async () => {
      const started = sourceGeneration.current;
      try {
        const [selection, prefs, resolvedAppleStatus] = await Promise.all([
          getTranslationSelection(),
          getSelectionBarPreferences(),
          getAppleTranslationStatus("zh"),
        ]);
        if (!alive) return;
        if (targetRef.current === "zh") {
          appleStatusRequest.current++;
          appleAvailableRef.current = resolvedAppleStatus.available;
          setAppleStatus(resolvedAppleStatus);
        }
        if (!selection.id || selection.id <= latestSelection.current) return;
        latestSelection.current = selection.id;
        // Opening an existing popup without a selection only brings it to the front.
        if (!selection.text.trim()) {
          if (sourceOrigin.current === "empty" && started === sourceGeneration.current) setMessage(selection.message);
          return;
        }
        if (sourceOrigin.current === "manual" || (sourceOrigin.current === "empty" && started !== sourceGeneration.current)) {
          setIncoming({ selection, prefs });
          return;
        }
        appleStatusRequest.current++;
        appleAvailableRef.current = resolvedAppleStatus.available;
        setAppleStatus(resolvedAppleStatus);
        applySelection({ selection, prefs });
      } catch (e) { if (alive) setError(messageOf(e)); }
    };
    void listen("translation-selection", receive).then((dispose) => {
      if (!alive) { dispose(); return; }
      unlisten = dispose;
      void receive();
    }).catch((e) => { if (alive) setError(messageOf(e)); });
    return () => { alive = false; unlisten?.(); };
  }, [popup, applySelection]);

  const closePopup = useCallback(() => requestLeave(() => setClosing(true)), [requestLeave]);
  useEffect(() => {
    if (!closing || savingBackground) return;
    stop();
    void closeConfirmedPopup(() => getCurrentWindow().close()).catch((e) => {
      setClosing(false);
      setError(messageOf(e));
    });
  }, [closing, savingBackground, stop]);
  useEffect(() => {
    if (!popup) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || composing.current) return;
      if (event.repeat) { event.preventDefault(); return; }
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      closePopup();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [popup, closePopup]);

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

  const updateBarPrefs = async (patch: Partial<SelectionBarPreferences>) => {
    setChangingBar(true);
    setError("");
    const next: SelectionBarPreferences = { ...barPrefs, ...patch };
    try {
      const saved = await setSelectionBarPreferences(next);
      setBarPrefs(saved ?? next);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setChangingBar(false);
    }
  };

  const togglePin = async () => {
    try { await getCurrentWindow().setAlwaysOnTop(!pinned); setPinned(!pinned); }
    catch (e) { setError(messageOf(e)); }
  };

  const draftLabel = heldText ? "截图和暂存的原文" : image ? "当前截图" : "尚未完成翻译的原文";
  const approveReplacement = async (message: string) => {
    const version = sourceGeneration.current;
    return await confirmAction(message) && version === sourceGeneration.current;
  };
  const clear = async (restoreText = false) => {
    if (!restoreText && sourceDirty && !await approveReplacement(`确定清空${draftLabel}？`)) return;
    const restored = restoreText ? heldText : null;
    if (restoreText) restoreRange.current = restored?.range ?? [0, 0];
    sourceOrigin.current = restored?.origin ?? "empty";
    setActiveDirty(restored?.dirty ?? false);
    setText(restored?.text ?? "");
    setHeldText(null);
    if (!restoreText) setIncoming(null);
    setSelection(null); void changeLookup(null); setShowSource(false); setImageViewer(false);
    stop(); sourceGeneration.current += 1;
    setImage(""); setImageLoading(false); setOutput(""); setError(""); setMessage(""); setCopied(false);
    if (fileInput.current) fileInput.current.value = "";
  };
  const selectImage = async (file: File) => {
    if (image && activeDirty && !await approveReplacement("当前截图尚未完成翻译，确定更换截图？")) return;
    stop();
    const current = ++sourceGeneration.current;
    setSelection(null); void changeLookup(null); setShowSource(false);
    setImageLoading(true); setError(""); setOutput(""); setCopied(false);
    try {
      const data = await readTranslationImage(file);
      if (current !== sourceGeneration.current) return;
      sourceGeneration.current++;
      setImageLoading(false);
      const input = sourceInput.current;
      if (text) setHeldText({
        text, dirty: activeDirty, origin: sourceOrigin.current,
        range: [input?.selectionStart ?? text.length, input?.selectionEnd ?? text.length],
      });
      composing.current = false;
      markInput(true); setImage(data); setText("");
      setMessage(text || heldText ? "移除截图可恢复原文" : "");
    } catch (e) {
      if (current === sourceGeneration.current) { setImageLoading(false); setError(messageOf(e)); }
    }
  };
  const pasteFromClipboard = async () => {
    const current = ++sourceGeneration.current;
    const input = sourceInput.current;
    const start = input?.selectionStart ?? 0;
    const end = input?.selectionEnd ?? 0;
    setImageLoading(false);
    try {
      const value = await navigator.clipboard.readText();
      if (current !== sourceGeneration.current) return;
      if (!value.trim()) {
        setMessage("剪贴板暂无可粘贴的文本");
        return;
      }
      const next = start < end ? text.slice(0, start) + value + text.slice(end) : value;
      if (next === text && !image) return;
      if (sourceDirty && !await approveReplacement(`确定用剪贴板内容替换${start < end ? "选中的文字" : draftLabel}？`)) return;
      sourceGeneration.current++;
      stop();
      setSelection(null);
      setShowSource(false);
      setImage("");
      setImageLoading(false);
      setHeldText(null);
      markInput(true); setText(next);
      setOutput("");
      setError("");
      setCopied(false);
      setMessage("已从剪贴板粘贴文本");
    } catch {
      if (current !== sourceGeneration.current) return;
      setError(`无法读取剪贴板，请直接按 ${shortcutLabel("V")} 粘贴`);
    }
  };

  const swapTranslationToSource = async () => {
    if (!output.trim() || busy) return;
    if (sourceDirty && !await approveReplacement(`确定用译文替换${draftLabel}？`)) return;
    stop();
    setSelection(null);
    setShowSource(false);
    sourceGeneration.current += 1;
    setImage("");
    setImageLoading(false);
    setHeldText(null);
    markInput(true); setText(output);
    setTarget((current) => (current === "zh" ? "en" : "zh"));
    setOutput("");
    setError("");
    setCopied(false);
    setMessage("已将译文填入原文并切换目标语言");
  };

  const switchEngine = (nextEngine: TranslationEngine) => {
    if (nextEngine === engine) return;
    stop();
    setOutput("");
    setShowSource(false);
    setMessage("");
    setCopied(false);
    setError("");
    if (popup) {
      setBarPrefs((prev) => ({ ...prev, engine: nextEngine }));
      void invoke("set_selection_bar_engine", { engine: nextEngine })
        .catch(() => setError("本次已切换，未能保存下次划词的引擎设置"));
    } else {
      void updateBarPrefs({ engine: nextEngine });
    }
  };

  const retryWithAi = () => {
    if (busy || changingBar || preparingApple || !text.trim() || image || config?.configured === false) return;
    stop();
    setError("");
    setBarPrefs((prev) => ({ ...prev, engine: "ai" }));
    if (popup) {
      void invoke("set_selection_bar_engine", { engine: "ai" })
        .catch(() => setError("本次已切换，未能保存下次划词的引擎设置"));
    } else {
      void updateBarPrefs({ engine: "ai" });
    }
    void translate(text, target, "ai", undefined, dictionaryResult);
  };

  const downloadAppleLanguagePack = async () => {
    if (preparingAppleRef.current) return;
    const lang = target;
    const textAtStart = text;
    const srcGen = sourceGeneration.current;
    const runGen = generation.current;
    const dictAtStart = dictionaryResult;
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
        if (srcGen === sourceGeneration.current && runGen === generation.current && targetRef.current === lang) {
          setError("");
          if (textAtStart.trim() && !image && engine === "fast") {
            void translate(textAtStart, lang, "fast", undefined, dictAtStart);
          } else {
            setMessage("系统离线语言包已下载，可离线翻译");
          }
        }
      } else if (srcGen === sourceGeneration.current && runGen === generation.current) {
        setError(
          status === "supported" ? APPLE_DOWNLOAD_INCOMPLETE_ERROR : APPLE_UNSUPPORTED_ERROR,
          true,
        );
      }
    } catch (e) {
      if (mountedRef.current && srcGen === sourceGeneration.current && runGen === generation.current) {
        setError(messageOf(e), true);
      }
    } finally {
      preparingAppleRef.current = false;
      if (mountedRef.current) setPreparingApple(false);
    }
  };

  const openShortcutSettings = useCallback(() => {
    const details = shortcutDetails.current;
    if (!details) return;
    details.open = true;
    details.querySelector("summary")?.focus();
    details.scrollIntoView?.({ block: "start" });
  }, []);
  useEffect(() => {
    if (hash === "#selection") openShortcutSettings();
  }, [hash, openShortcutSettings]);
  const needsConfig = (Boolean(image) || engine === "ai") && config?.configured === false;
  const canTranslate = !busy && !changingBar && !preparingApple && !imageLoading && !needsConfig
    && Boolean(text.trim() || image) && [...text].length <= 8000;
  const run = () => { if (canTranslate) void translate(text, target, engine, image || undefined); };
  const appleAvailable = appleStatus.available;
  const appleInstalled = appleAvailable && appleStatus.status === "installed";
  const aiRecipient = config?.configured ? config.displayName : "AI 服务商";
  const backgroundSuffix = savedBackground?.trim() ? "和翻译背景" : "";
  const fastText = !image && engine === "fast";
  const subject = fastText ? "原文" : (image ? "截图" : "原文") + backgroundSuffix;
  const nextService = fastText ? (appleAvailable ? "系统离线" : "有道") : aiRecipient;
  const sending = fastText
    ? (appleAvailable
      ? (appleInstalled
        ? "macOS 系统自带离线翻译，不上传原文，也不附带翻译背景。"
        : "macOS 系统离线翻译（需先下载语言包），翻译在本地完成，不上传原文。")
      : "原文会发给有道，不附带翻译背景。")
    : `${subject}会发给 ${aiRecipient}。`;
  let disclosure = image ? needsConfig ? "截图尚未发送。" : "点击翻译后，" + sending : sending;
  if (requestService && (output || busy)) {
    const current = requestService === "系统离线"
      ? "本次使用 macOS 系统自带离线翻译，不上传原文。"
      : requestService === "有道" ? "本次使用有道。" : `本次使用 ${requestService}。`;
    disclosure = current + (needsConfig ? "下次翻译前请先配置 AI 服务。"
      : nextService !== requestService ? "下次翻译时，" + sending
      : fastText
        ? (appleAvailable ? "仅在本地处理原文，不附带翻译背景。" : "仅使用原文，不附带翻译背景。")
        : `再次翻译会发送${subject}。`);
  }
  const selectionRecipient = engine === "fast"
    ? (appleAvailable ? "选中句段使用 macOS 系统离线翻译（查词发给有道）" : "选中文字会发给有道")
    : `选中文字${backgroundSuffix}会发给 ${aiRecipient}`;
  const instantHint = barPrefs.enabled || barPrefs.triggerMode === "instant";
  const outputPlaceholder = needsConfig && text.trim() && !popup
    ? (appleAvailable ? "请先配置 AI 服务，或切换到系统离线。" : "请先配置 AI 服务，或切换到有道极速。") : "译文";
  const showErrorAppleDownload = Boolean(
    error && engine === "fast" && !image && !busy && !dictionaryResult && (
      isAppleDownloadRequiredError(error) || (fastError && appleStatus.status === "supported")
    ),
  );
  const showErrorAiRecovery = Boolean(
    error && fastError && engine === "fast" && !image && !busy && text.trim() && config?.configured !== false,
  );
  const showInlineAppleDownload = Boolean(
    !image && engine === "fast" && appleStatus.status === "supported" && !showErrorAppleDownload,
  );
  return (
    <section className={`translation-page${popup ? " translation-popup" : ""}`} data-unsaved={dirty || sourceDirty || undefined}
      data-save-pending={savingBackground || undefined} inert={closing} onPaste={(event) => {
      if (document.querySelector("dialog[open]") || (event.target as HTMLElement).closest(".translation-lookup-drawer, .translation-background")) return;
      const file = Array.from(event.clipboardData.items).find((item) => item.type.startsWith("image/"))?.getAsFile();
      if (file) { event.preventDefault(); void selectImage(file); }
    }}>
      {popup && <PopupDraftGuard warn={setError} />}
      {!popup && <FeatureGuide name="translation" skip={hash === "#selection"} />}
      {popup ? (
        <header className="translation-header">
          <h1><Languages aria-hidden="true" size={20} />翻译</h1>
          <div className="translation-actions">
            <button className="icon-button" aria-label="固定窗口" aria-pressed={pinned} onClick={() => void togglePin()}><Pin size={17} /></button>
            <button className="icon-button" aria-label="关闭翻译" onClick={closePopup}><X size={19} /></button>
          </div>
        </header>
      ) : (
        <header className="language-studio-header">
          <div className="language-studio-left">
            <Link className="utility-return" to="/tools"><ArrowLeft aria-hidden="true" size={15} />返回工具箱</Link>
            <TranslationNav />
          </div>
          <div className="language-studio-right">
            <button className="button-secondary" onClick={() => void openTranslationPopup().catch((e) => setError(messageOf(e)))}><AppWindow size={15} aria-hidden="true" />打开浮窗</button>
            {!macAppStore && <button className="button-secondary" {...tip("selection")} onClick={openShortcutSettings}><SlidersHorizontal size={15} aria-hidden="true" />划词设置</button>}
          </div>
        </header>
      )}

      <EngineSelector
        engine={engine}
        config={config}
        onChange={switchEngine}
        disabled={changingBar}
        screenshot={Boolean(image)}
        popup={popup}
        appleStatus={appleStatus}
      />
      <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp,image/bmp" aria-label="上传翻译截图"
        onChange={(event) => { const file = event.target.files?.[0]; if (file) void selectImage(file); event.target.value = ""; }} />

      {needsConfig && (image
        ? <p role="alert" className="translation-error">截图需要支持图片输入的 AI 模型。请先配置模型，或移除截图。</p>
        : popup && <div className="translation-language-hint">
            <span>{appleAvailable ? "macOS 系统离线翻译无需 API Key，不上传原文。" : "有道无需 API Key，翻译时会收到原文。"}</span>
            <button type="button" className="dictionary-clear" disabled={changingBar} onClick={() => switchEngine("fast")}>
              {appleAvailable ? "使用系统离线翻译" : "使用有道极速翻译"}
            </button>
          </div>
      )}
      {showInlineAppleDownload && (
        <div className="translation-language-hint translation-apple-hint" role="status">
          <span>需先下载「英语 / 简体中文」系统语言包才能离线翻译。</span>
          <button
            type="button"
            className="button-secondary translation-error-recovery"
            disabled={preparingApple || changingBar || busy}
            onClick={() => void downloadAppleLanguagePack()}
          >
            {preparingApple ? "正在下载语言包…" : "下载系统语言包"}
          </button>
        </div>
      )}
      {incoming && <div ref={incomingPanel} className="translation-incoming" role="status">
        <p>新选区　<bdi>{incoming.selection.text}</bdi></p>
        <span>{incoming.prefs.engine === "fast" ? (appleAvailable && !incoming.selection.dictionary ? "系统离线" : "有道极速") : aiRecipient}</span>
        <button type="button" className="dictionary-clear" onClick={() => setIncoming(null)}>保留原文</button>
        <button type="button" className="button-secondary" onClick={() => applySelection(incoming)}>替换并翻译</button>
      </div>}
      {imageLoading && <p className="translation-paste-hint">正在读取截图…</p>}

      {!image && target === "zh" && isChineseOnly(text) && <div className="translation-language-hint"><span>原文是中文，是否要翻译成英文？</span><button className="dictionary-clear" onClick={() => { stop(); setTarget("en"); setOutput(""); setMessage(""); setError(""); }}>切换为 English</button></div>}
      <div className="translation-studio-card">
        <div className="translation-workspace" onMouseUp={() => {
          const selected = window.getSelection();
          const value = selected?.toString().trim() ?? "";
          if (!popup && value && value.length <= 120) setSelection({ term: value, context: (selected?.anchorNode?.parentElement?.closest("p,li")?.textContent ?? text).slice(0, 2000) });
        }}>
          <section className="translation-panel">
            <header>
              <label htmlFor="translation-source" title="原文（自动识别语言）">原文</label>
              <div className="translation-panel-header-tools">
                <button type="button" className="translation-mini-action" onClick={() => fileInput.current?.click()}
                  data-tour="translation-image" title="截图翻译需要支持图片输入的 AI 模型">
                  <ImageUp aria-hidden="true" size={15} />{image ? "更换截图" : engine === "fast" ? "AI 截图翻译" : "截图翻译"}
                </button>
                <button type="button" className="translation-mini-action" onClick={() => void pasteFromClipboard()} title="从剪贴板粘贴文本">
                  <ClipboardPaste aria-hidden="true" size={13} />粘贴
                </button>
                {(text || image || output || error || imageLoading || busy) && (
                  <button type="button" className="translation-mini-action" aria-label="一键清空" onClick={() => void clear()}>
                    <Trash2 aria-hidden="true" size={14} />清空
                  </button>
                )}
              </div>
            </header>
            {image ? <div className="translation-image-preview"><button ref={imageButton} className="translation-image-open" aria-label="放大核对截图" onClick={() => setImageViewer(true)}><img src={image} alt="待翻译截图" /></button><div className="translation-copy-actions"><button className="button-secondary" onClick={() => setImageViewer(true)}>放大核对</button><button className="dictionary-clear" onClick={() => void clear(true)}>移除截图，改用文本</button></div></div> : <textarea ref={sourceInput} id="translation-source" value={text} placeholder="输入或粘贴原文" spellCheck={false}
              onSelect={(event) => { const input = event.currentTarget; const value = input.value.slice(input.selectionStart, input.selectionEnd).trim(); if (!popup && value && value.length <= 120) setSelection({ term: value, context: input.value.slice(Math.max(0, input.selectionStart - 800), input.selectionEnd + 800).slice(0, 2000) }); }}
              onChange={(event) => { stop(); setSelection(null); setShowSource(false); sourceGeneration.current += 1; setImageLoading(false); markInput(!!event.target.value); setText(event.target.value); setOutput(""); setMessage(""); setError(""); setCopied(false); }}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onBlur={() => { composing.current = false; }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.defaultPrevented) return;
                // WebKit may report only 229 on the final IME commitment key.
                if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (!event.repeat) run();
              }} />}
            <footer className="translation-source-footer">
              <div className="translation-source-meta">
                {text && <span>{[...text].length} / 8000</span>}
                <span role="status" className="translation-status-text">{message}</span>
                {busy && <span className="translation-elapsed" aria-label="已等待时间">{elapsed} 秒</span>}
              </div>
              <div className="translation-run-right">
                {busy ? (
                  <button className="button-secondary" onClick={() => { stop(); setMessage("已停止，当前译文可能不完整"); }}>
                    <Square aria-hidden="true" size={13} />停止
                  </button>
                ) : (
                  <button
                    className="button-primary translation-submit-btn"
                    disabled={!canTranslate}
                    onClick={run}
                  >
                    {output ? "重新翻译" : "翻译"}{!image && <kbd aria-hidden="true">{shortcutLabel("Enter")}</kbd>}
                  </button>
                )}
              </div>
            </footer>
          </section>
          <section className="translation-panel">
            <header>
              <div className="translation-panel-title">
                <label className="sr-only" htmlFor="translation-target">译文</label>
                <select id="translation-target" value={target}
                  onChange={(event) => { stop(); setShowSource(false); setSelection(null); setTarget(event.target.value as TranslationTarget); setOutput(""); setMessage(""); setError(""); setCopied(false); }}>
                  <option value="zh">简体中文</option><option value="en">English</option>
                </select>
              </div>
              <div className="translation-panel-header-tools">
                {output && <button type="button" className="translation-mini-action" disabled={busy} onClick={swapTranslationToSource} title="将译文填入原文并切换目标语言">
                  <ArrowLeftRight aria-hidden="true" size={13} />填入原文
                </button>}
              </div>
            </header>
            <div className={`translation-output${!output ? " empty" : ""}`} aria-label="翻译结果" aria-busy={busy}>
              <div ref={outputRef} hidden={showSource}>{output ? <TranslationResult text={output} busy={busy} dictionary={dictionaryResult} /> : <span className="translation-placeholder">{busy ? "翻译中…" : outputPlaceholder}</span>}</div>
              {showSource && <pre className="translation-source-view">{output || "暂无译文源码"}</pre>}
            </div>
            <footer>
              <div className="translation-copy-actions">
                {output && <>
                  <button className="dictionary-clear" aria-pressed={showSource} onClick={() => setShowSource(!showSource)}>{showSource ? "显示译文" : "核对源码"}</button>
                  <button className="translation-mini-action" onClick={() => void copy()}>{copied === "source" ? "已复制" : "复制源码"}</button>
                </>}
                <button className="button-secondary" disabled={!output} onClick={() => void copy(true)}><Copy aria-hidden="true" size={14} />{copied === "plain" ? "纯文本已复制" : "复制译文"}</button>
              </div>
            </footer>
          </section>
        </div>
        <p className="translation-privacy translation-recipient">
          <Globe size={15} aria-hidden="true" />
          {disclosure + (image && !needsConfig ? "方寸不保存截图历史。" : "")}
        </p>
      </div>

      {selection && <div className="translation-selection-actions"><span>已选择：{selection.term}</span><button className="button-secondary" onClick={() => void changeLookup({ ...selection, engine })}>查词与收藏</button><button className="dictionary-clear" onClick={() => setSelection(null)}>取消选择</button></div>}
      {lookupSelection && <aside ref={lookupDrawer} className="translation-lookup-drawer" aria-label="阅读查词" onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !(event.target as HTMLElement).closest("dialog")) {
          event.stopPropagation();
          void changeLookup(null);
        }
      }}>
        <header><strong>阅读查词</strong><button ref={lookupCloseRef} className="icon-button" aria-label="关闭查词侧栏" onClick={() => void changeLookup(null)}><X size={18} /></button></header>
        <DictionaryPage key={`${lookupSelection.engine}-${lookupSelection.term}-${lookupSelection.context}`} initialEngine={lookupSelection.engine} embedded initialTerm={lookupSelection.term} initialContext={lookupSelection.context} />
      </aside>}
      {imageViewer && image && <TranslationImageViewer src={image} onClose={() => setImageViewer(false)} />}
      {error && (
        <div className="translation-error translation-error-bar">
          <p role="alert">{error}</p>
          {(showErrorAppleDownload || showErrorAiRecovery) && (
            <div className="translation-error-actions">
              {showErrorAppleDownload && (
                <button
                  type="button"
                  className="button-primary translation-error-download"
                  disabled={preparingApple || changingBar}
                  onClick={() => void downloadAppleLanguagePack()}
                >
                  {preparingApple ? "正在下载语言包…" : "下载系统语言包"}
                </button>
              )}
              {showErrorAiRecovery && (
                <button
                  type="button"
                  className="button-secondary translation-error-recovery"
                  disabled={changingBar || preparingApple}
                  onClick={retryWithAi}
                >
                  改用 AI 精译
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="translation-options">
        {!popup && !macAppStore && <details ref={shortcutDetails} className="translation-shortcut" aria-label="划词与快捷键" onToggle={revealOptions}>
          <summary className="translation-option-row">
            <MousePointer2 size={18} aria-hidden="true" />
            <strong>划词与快捷键</strong>
            <span>{barPrefs.enabled ? barPrefs.triggerMode === "instant" ? "划词即译" : "点图标译" : shortcut?.enabled ? "仅快捷键" : "未开启"}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="translation-shortcut-grid">
            <section className="translation-shortcut-row">
              <details className="translation-access">
                <summary aria-label="取词权限说明" title="查看取词方式与发送范围">取词权限<Info size={16} aria-hidden="true" /></summary>
                <p id="selection-access">{isWindows() ? "方寸通过 Windows 辅助功能读取选中文字，跳过密码框。仅在 Edge 内置 PDF 和 SumatraPDF 中，可能临时复制选区并尝试还原剪贴板。系统剪贴板历史可能保留选区。" : "方寸用 macOS 辅助功能读取选中文字。读取失败时会临时复制选区，再尝试恢复剪贴板。"}</p>
                <p>点击图标或按快捷键后，{selectionRecipient}。划词即译和浮窗自动连读会自动发送新选区。</p>
              </details>
              {isWindows() && shortcut?.supported && <span className="translation-permission-badge ready">无需额外授权</span>}
              {!isWindows() && shortcut?.supported && (
                shortcut.accessibilityGranted ? <span className="translation-permission-badge ready" title="辅助功能已就绪">已授权</span> : (
                  <button
                    type="button"
                    className="button-secondary"
                    aria-label="申请辅助功能权限"
                    aria-describedby="selection-access"
                    title="申请 macOS 辅助功能权限"
                    onClick={() => void requestAccessibility().then(() => getShortcutStatus()).then(setShortcut).catch((e) => setError(messageOf(e)))}
                  >
                    申请权限
                  </button>
                )
              )}
            </section>

            <section className="translation-shortcut-row">
              <div>
                <h4 title="选中单词看释义，选中句子看译文">划词浮条</h4>
                {instantHint && (
                  <p id="instant-sending">
                    {engine === "fast" && appleAvailable
                      ? "划词即译会在本地用系统离线翻译新选区（查词发给有道）。"
                      : `划词即译会将新选区${engine === "ai" ? backgroundSuffix : ""}自动发给 ${engine === "fast" ? "有道" : aiRecipient}。`}
                  </p>
                )}
              </div>
              <div className="translation-shortcut-controls">
                <div className="translation-mode-segmented" role="group" aria-label="划词触发方式">
                  <button
                    type="button"
                    aria-label="点图标译"
                    aria-pressed={barPrefs.triggerMode === "pill"}
                    disabled={!shortcut?.supported || changingBar}
                    className={barPrefs.triggerMode === "pill" ? "active" : ""}
                    onClick={() => void updateBarPrefs({ triggerMode: "pill" as SelectionTriggerMode })}
                  >
                    点图标译
                  </button>
                  <button
                    type="button"
                    aria-label="划词即译"
                    title="选中文字后自动发送并翻译"
                    aria-describedby={instantHint ? "instant-sending" : undefined}
                    aria-pressed={barPrefs.triggerMode === "instant"}
                    disabled={!shortcut?.supported || changingBar}
                    className={barPrefs.triggerMode === "instant" ? "active" : ""}
                    onClick={() => void updateBarPrefs({ triggerMode: "instant" as SelectionTriggerMode })}
                  >
                    划词即译
                  </button>
                </div>
                <button
                  type="button"
                  className="selection-switch"
                  role="switch"
                  aria-label="启用划词浮条"
                  aria-describedby={barPrefs.triggerMode === "instant" ? "instant-sending" : undefined}
                  aria-checked={barPrefs.enabled}
                  disabled={!shortcut?.supported || changingBar}
                  onClick={() => void updateBarPrefs({ enabled: !barPrefs.enabled })}
                />
              </div>
            </section>

            <section className="translation-shortcut-row">
              <h4 title="合并跨行的单词，保留原有分段">合并 PDF 断行</h4>
              <button
                type="button"
                className="selection-switch"
                role="switch"
                aria-label="开启 PDF 自动合并断行"
                aria-checked={barPrefs.unwrapPdf}
                disabled={!shortcut?.supported || changingBar}
                onClick={() => void updateBarPrefs({ unwrapPdf: !barPrefs.unwrapPdf })}
              />
            </section>

            <section className="translation-shortcut-row">
              <h4 title="选中文字后按快捷键，在光标旁查看译文">划词快捷键 <kbd>{isWindows() ? "Ctrl+Alt+T" : "⌘⇧T"}</kbd></h4>
              <button
                type="button"
                className="selection-switch"
                role="switch"
                aria-label={shortcut?.enabled ? "关闭划词快捷键" : "开启划词快捷键"}
                aria-checked={shortcut?.enabled ?? false}
                disabled={!shortcut?.supported || changingShortcut}
                onClick={() => void toggleShortcut()}
              />
            </section>
          </div>

          {shortcut && !shortcut.supported && <p className="translation-permission">当前系统暂不支持划词。</p>}
        </details>}

        <details ref={backgroundPanel} className="translation-background" onToggle={revealOptions}>
          <summary className="translation-option-row">
            <BookOpenText aria-hidden="true" size={18} />
            <strong>翻译背景</strong>
            <span>{background.conflict ? "存在冲突" : dirty ? "未保存" : savedBackground?.trim() ? "已设置" : "未设置"}</span>
            <ChevronDown aria-hidden="true" size={16} />
          </summary>
          <label htmlFor="translation-background">专业领域与术语偏好</label>
          <textarea id="translation-background" value={background.value} disabled={savingBackground || savedBackground === null}
            placeholder="例如，阅读机器人论文时，保留 VLA 等缩写。"
            onChange={(event) => background.change(event.target.value)} />
          {background.conflict && <div className="translation-conflict">
            <strong role="alert">翻译背景已在其他窗口更改</strong>
            <p>上方是你的草稿，下方是已保存版本。</p>
            <blockquote>{savedBackground || "（未设置）"}</blockquote>
            <div className="translation-background-actions">
              <button type="button" className="button-secondary" disabled={savingBackground || background.readFailed}
                onClick={() => background.change(savedBackground ?? "")}>采用已保存版本</button>
              <button type="button" className="button-secondary" disabled={savingBackground || background.readFailed}
                onClick={() => void background.save(true)}>用我的版本覆盖</button>
            </div>
          </div>}
          <div className="translation-background-actions">
            <span>{[...background.value].length} / 2000 字</span>
            {background.message && <span role={background.readFailed ? "alert" : "status"}>{background.message}</span>}
            {background.readFailed
              ? <button className="button-secondary" onClick={() => void background.refresh()}>重新读取</button>
              : !background.conflict && <button className="button-secondary" disabled={savingBackground || !dirty}
                  onClick={() => void background.save()}>{savingBackground ? "保存中…" : "保存背景"}</button>}
          </div>
          <p>背景保存在本机，翻译页与浮窗共用。只有已保存的背景会随 AI 翻译、截图翻译和 AI 查词发送。</p>
        </details>
      </div>
      {leaveDialog}
    </section>
  );
}
