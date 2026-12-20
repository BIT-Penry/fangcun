import { confirmAction } from "../../shared/confirmAction";
import { macAppStore } from "../../shared/distribution";
import { isWindows } from "../../shared/platform";
import { tip } from "../guide/tips";
import { FeatureGuide, GuideSettings } from "../guide/Guide";
import { UpdateSettings } from "./Updates";
import { useEffect, useState } from "react";
import { Archive, Check, ChevronDown, ChevronRight, Clipboard, Code2, FileInput, FileText, MessageSquare, ListRestart, Monitor, Moon, RotateCcw, SlidersVertical, Sun, Trash2 } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { useTheme } from "../../app/theme/ThemeProvider";
import type { ThemePreference } from "../../app/theme/theme";
import { useBackupService } from "./BackupContext";
import { RESTORE_RECEIPT, type SelectedBackup } from "./BackupService";
import { BackupCoverage, RestoreDialog } from "./BackupDetails";
import { getLegacyBackupName } from "../../shared/db/database";
import { openExternalUrl } from "../../shared/openExternal";
import type { BrowserPreference } from "../../shared/openExternal";
import { deleteAiServiceConfig, getAiServiceConfig, listAiModels, saveAiServiceConfig, type AiProviderId, type AiServiceConfig, type AiSettings } from "../../shared/aiService";
import { AI_PRESETS, KIMI_FAST_MODEL, KIMI_MAIN_MODEL, presetForConfig, textModelMode, type TextModelMode } from "./aiPresets";
import { SECTIONS } from "./settingsSections";
import { iconColors, providerLogo, readIconColor, readLogo, storeIconColor, storeLogo } from "./providerLogo";
import "./settings.css";

function ServiceInitial({ name, tone }: { name: string; tone: typeof iconColors[number] }) {
  const initial = Array.from(name.trim())[0]?.toUpperCase();
  return <span className="provider-symbol provider-initial" aria-hidden="true"
    style={{ backgroundColor: tone.background, color: tone.color }}>
    {initial || <SlidersVertical size={20} />}
  </span>;
}

function cardId(id: string, config: AiServiceConfig) {
  if (id !== "legacy") return id;
  const preset = presetForConfig(config);
  return preset === "custom" ? id : preset;
}

const PROJECT_URL = "https://github.com/BIT-Penry/fangcun";
const SAVE_LABEL = { idle: "", saving: "保存中…", saved: "已保存", error: "保存失败" };
const KIMI_TEXT_MODES = [["fast", "快速模型"], ["main", "跟随主模型"], ["custom", "自定义"]] as const;

function isRemoteHttp(value: string) {
  try {
    const { protocol, hostname } = new URL(value);
    return protocol === "http:" && !["localhost", "localhost.", "[::1]"].includes(hostname)
      && !/^127(?:\.\d+){3}$/.test(hostname);
  } catch { return false; } // The backend reports malformed URLs on validation.
}

const OPTIONS: readonly { value: ThemePreference; label: string; icon: typeof Monitor }[] = [
  { value: "system", label: "跟随系统", icon: Monitor },
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
];

const BROWSER_OPTIONS: readonly { value: BrowserPreference; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "safari", label: "Safari" },
  { value: "chrome", label: "Chrome" },
  { value: "edge", label: "Edge" },
  { value: "firefox", label: "Firefox" },
];

export function SettingsPage() {
  const { hash } = useLocation();
  const windows = isWindows();
  const section = SECTIONS.find(({ id }) => hash === `#${id}`) ?? SECTIONS[0];
  const { preference, setPreference, saveStatus } = useTheme();
  const { preference: browserPreference, setPreference: setBrowserPreference, saveStatus: browserSaveStatus } = useBrowserPreference();
  const backupService = useBackupService();
  const legacyBackup = getLegacyBackupName();
  const [appInfo, setAppInfo] = useState<{ version: string; dataLocation: string } | null>(null);
  const [infoFailed, setInfoFailed] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const [linkError, setLinkError] = useState("");
  const [backupStatus, setBackupStatus] = useState<"idle" | "working" | "success" | "error">("idle");
  const [backupMessage, setBackupMessage] = useState("");
  const [pendingBackup, setPendingBackup] = useState<SelectedBackup | null>(null);
  const [aiProvider, setAiProvider] = useState<AiProviderId>("deepseek");
  const [aiPreset, setAiPreset] = useState("deepseek");
  const [aiDisplayName, setAiDisplayName] = useState("DeepSeek");
  const [aiBaseUrl, setAiBaseUrl] = useState("https://api.deepseek.com");
  const [aiModel, setAiModel] = useState("deepseek-v4-flash");
  const [aiTranslationModel, setAiTranslationModel] = useState("");
  const [kimiMode, setKimiMode] = useState<TextModelMode>("fast");
  const [aiKey, setAiKey] = useState("");
  const [savedAiConfig, setSavedAiConfig] = useState<AiSettings | null>(null);
  const [tone, setTone] = useState(iconColors[0]);
  const [logo, setLogo] = useState("");
  const [loadingLogo, setLoadingLogo] = useState(false);
  const profiles = Object.entries(savedAiConfig?.profiles ?? {}).map(([id, config]) =>
    ({ id, config, card: cardId(id, config) }));
  const selected = profiles.find((entry) => entry.card === aiPreset);
  // Capture values before the first edit. A user can undo a change without
  // saving it. Never include credentials in this comparison.
  const fields = [aiDisplayName, aiBaseUrl, aiModel, aiTranslationModel, kimiMode, logo, selected ? "" : tone.name];
  const [original, setOriginal] = useState<string[] | null>(null);
  const [iconSaveFailed, setIconSaveFailed] = useState(false);
  const rememberConnection = () => setOriginal(previous => previous ?? fields);
  const connectionChanged = iconSaveFailed || !!original?.some((value, i) => value !== fields[i]);
  const editingConnection = connectionChanged || !!aiKey || loadingLogo;
  const customCards = profiles.filter(({ card }) => !AI_PRESETS.some((preset) => preset.id === card));
  const options: (typeof AI_PRESETS[number] & { logo?: string; tone?: typeof iconColors[number] })[] = [...AI_PRESETS.filter((preset) => preset.id !== "custom"),
    ...customCards.map(({ id, card, config }) => ({
      id: card, label: config.displayName, domain: config.baseUrl, icon: "", logo: readLogo(id), tone: readIconColor(id), ...config,
    })), AI_PRESETS.find((preset) => preset.id === "custom")!];
  const [aiStatus, setAiStatus] = useState<"loading" | "idle" | "saving" | "saved" | "error">("loading");
  const [aiMessage, setAiMessage] = useState("正在读取智能服务配置…");
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [aiModelsLoading, setAiModelsLoading] = useState(false);
  const [aiAttempt, setAiAttempt] = useState(0);

  const readAppInfo = () => {
    setInfoFailed(false);
    void backupService.getAppInfo().then(setAppInfo).catch(() => setInfoFailed(true));
  };

  useEffect(() => {
    readAppInfo();
  }, [backupService]);

  useEffect(() => {
    if (section.id !== "data") return;
    try {
      const safetyPath = window.sessionStorage.getItem(RESTORE_RECEIPT);
      if (!safetyPath) return;
      window.sessionStorage.removeItem(RESTORE_RECEIPT);
      setBackupStatus("success");
      setBackupMessage(`恢复成功。恢复前的安全副本已保存至 ${safetyPath}`);
    } catch { /* Storage unavailable: the service shows the path before reloading. */ }
  }, [section.id]);

  useEffect(() => {
    if (copyStatus !== "copied") return;
    const timer = window.setTimeout(() => setCopyStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  useEffect(() => {
    if (section.id !== "ai" || savedAiConfig) return;
    let active = true;
    setAiStatus("loading");
    setAiMessage("正在读取智能服务配置…");
    void getAiServiceConfig(true)
      .then((config) => {
        if (!active) return;
        setSavedAiConfig(config);
        setAiProvider(config.provider);
        const card = config.profileId ? cardId(config.profileId, config) : presetForConfig(config);
        setAiPreset(card);
        setTone(readIconColor(config.profileId));
        setLogo(config.profileId ? readLogo(config.profileId) : "");
        setAiDisplayName(config.displayName);
        setAiBaseUrl(config.baseUrl);
        setAiModel(config.model);
        loadTextModel(config);
        setAiStatus("idle");
        setAiMessage(isRemoteHttp(config.baseUrl)
          ? "已暂停请求，原有配置已保留"
          : config.configured ? `已启用 ${config.displayName}` : "尚未配置 AI 服务");
      })
      .catch(() => {
        if (!active) return;
        setAiStatus("error");
        setAiMessage(windows ? "无法读取加密配置，请检查文件和 Windows 登录用户" : "无法读取 macOS 钥匙串");
      });
    return () => { active = false; };
  }, [section.id, savedAiConfig, aiAttempt, windows]);

  function loadTextModel(config: Pick<AiServiceConfig, "provider" | "model" | "translationModel">) {
    const mode = textModelMode(config);
    setKimiMode(mode);
    setAiTranslationModel(mode === "custom" ? config.translationModel ?? "" : "");
  }

  const selectAiProvider = async (id: string) => {
    if (id === aiPreset || aiBusy) return;
    if (editingConnection && !await confirmAction("切换服务商会放弃尚未保存的配置，并清空本次输入的密钥。确定切换？")) return;
    const option = options.find((candidate) => candidate.id === id)!;
    const profile = profiles.find((entry) => entry.card === id);
    const saved = profile?.config;
    setTone(readIconColor(profile?.id));
    setLogo(profile ? readLogo(profile.id) : "");
    setAiPreset(id);
    setAiProvider(saved?.provider ?? option.provider);
    setAiDisplayName(saved?.displayName ?? (id === "custom" ? "" : option.label));
    setAiBaseUrl(saved?.baseUrl ?? option.baseUrl);
    setAiModel(saved?.model ?? option.model);
    loadTextModel(saved ?? option);
    setAiKey("");
    setOriginal(null);
    setIconSaveFailed(false);
    setAiModels([]);
    setAiStatus("idle");
    setAiMessage(saved
      ? `${saved.displayName} · 修改后需重新验证`
      : "尚未验证");
  };

  const loadAiModels = async () => {
    setAiModelsLoading(true);
    setAiStatus("idle");
    setAiMessage(`正在读取${aiDisplayName || "自定义服务"}的模型…`);
    try {
      const models = await listAiModels({ profileId: selected?.id, provider: aiProvider, displayName: aiDisplayName, baseUrl: aiBaseUrl, apiKey: aiKey });
      setAiModels(models);
      if (!models.includes(aiModel.trim())) {
        setAiModel(models[0]);
        rememberConnection();
      }
      setAiMessage(`已读取 ${models.length} 个可用模型`);
    } catch (error) {
      setAiModels([]);
      setAiStatus("error");
      setAiMessage(`${error instanceof Error ? error.message : String(error)}。仍可手动输入模型 ID`);
    } finally {
      setAiModelsLoading(false);
    }
  };

  const mainModel = aiModel.trim();
  const textModel = aiProvider === "kimi" && kimiMode === "fast" ? KIMI_FAST_MODEL
    : aiProvider === "kimi" && kimiMode === "main" ? mainModel : aiTranslationModel.trim();

  const saveAiService = async (activate = true) => {
    setAiStatus("saving");
    setAiMessage(`正在验证${aiDisplayName || "自定义服务"}连接…`);
    try {
      const translationModel = aiProvider === "kimi" && kimiMode === "fast" && mainModel === KIMI_MAIN_MODEL
        ? "" : textModel;
      const profileId = selected?.id ?? (aiPreset === "custom" ? crypto.randomUUID() : aiPreset);
      const payload = {
        profileId, activate,
        provider: aiProvider,
        displayName: aiDisplayName,
        baseUrl: aiBaseUrl,
        model: aiModel,
        apiKey: aiKey,
        ...(translationModel || savedAiConfig?.translationModel ? { translationModel } : {}),
      };
      const updated = await saveAiServiceConfig(payload);
      const config = updated.profiles?.[profileId];
      if (!config) throw new Error("未能读取保存的服务，请重新打开设置");
      setSavedAiConfig(updated);
      setAiPreset(cardId(profileId, config));
      setAiBaseUrl(config.baseUrl);
      setAiDisplayName(config.displayName);
      setAiKey("");
      setOriginal(null);
      const logoSaved = readLogo(profileId) === logo || storeLogo(profileId, logo);
      const ok = logoSaved && (readIconColor(profileId) === tone || storeIconColor(profileId, tone));
      setIconSaveFailed(!ok);
      setAiStatus(ok ? "saved" : "error");
      setAiMessage(!ok ? "配置已保存，图标保存失败" : activate
        ? `连接成功，已启用 ${config.displayName}` : `已保存 ${config.displayName}`);
    } catch (error) {
      setAiStatus("error");
      setAiMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const removeAiService = async () => {
    if (!selected || !await confirmAction(`删除「${selected.config.displayName}」及其 API Key？${selected.id === savedAiConfig?.profileId ? "当前智能服务将停用。" : ""}`)) return;
    setAiStatus("saving");
    try {
      const updated = await deleteAiServiceConfig(selected.id);
      storeLogo(selected.id, "");
      storeIconColor(selected.id);
      setSavedAiConfig(updated);
      setAiPreset(updated.profileId ? cardId(updated.profileId, updated) : presetForConfig(updated));
      setTone(readIconColor(updated.profileId));
      setLogo(updated.profileId ? readLogo(updated.profileId) : "");
      setAiProvider(updated.provider);
      setAiDisplayName(updated.displayName);
      setAiBaseUrl(updated.baseUrl);
      setAiModel(updated.model);
      loadTextModel(updated);
      setAiModels([]);
      setAiKey("");
      setOriginal(null);
      setIconSaveFailed(false);
      setAiStatus("idle");
      setAiMessage(`已删除 ${selected.config.displayName}`);
    } catch (error) {
      setAiStatus("error");
      setAiMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const copyDataLocation = async () => {
    if (!appInfo?.dataLocation) return;
    try {
      await navigator.clipboard.writeText(appInfo.dataLocation);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }
  };

  const createBackup = async () => {
    setBackupStatus("working");
    setBackupMessage("正在创建一致性快照…");
    try {
      const path = await backupService.createBackup();
      if (!path) {
        setBackupStatus("idle");
        setBackupMessage("");
        return;
      }
      setBackupStatus("success");
      setBackupMessage(`备份已保存至 ${path}`);
    } catch (error) {
      setBackupStatus("error");
      setBackupMessage(error instanceof Error ? error.message : "创建备份失败，请检查可用空间和目标目录权限后重试");
    }
  };

  const selectBackup = async () => {
    if (editingConnection) {
      setBackupStatus("error");
      setBackupMessage("恢复会重新载入应用。请先回到「智能服务」保存或放弃正在编辑的配置。");
      return;
    }
    setBackupStatus("working");
    setBackupMessage("正在读取并检查备份文件…");
    try {
      setPendingBackup(await backupService.selectBackup());
      setBackupStatus("idle");
      setBackupMessage("");
    } catch (error) {
      setBackupStatus("error");
      setBackupMessage(error instanceof Error ? error.message : "无法读取备份文件，请重新选择");
    }
  };

  const restoreBackup = async () => {
    if (!pendingBackup || backupStatus === "working") return;
    setBackupStatus("working");
    try {
      const safetyPath = await backupService.restoreBackup(pendingBackup);
      setBackupStatus("success");
      setBackupMessage(`恢复成功。恢复前的安全副本已保存至 ${safetyPath}`);
    } catch (error) {
      setBackupStatus("error");
      setBackupMessage(error instanceof Error ? error.message : "恢复失败，当前资料未被替换");
    } finally {
      setPendingBackup(null);
    }
  };

  const normalizedAiBaseUrl = aiBaseUrl.trim().replace(/\/$/, "");
  const needsHttps = aiProvider === "custom" && isRemoteHttp(normalizedAiBaseUrl);
  const canReuseAiKey = Boolean(
    selected && selected.config.provider === aiProvider
    && selected.config.baseUrl === normalizedAiBaseUrl,
  );
  const aiFormComplete = Boolean(
    !needsHttps && mainModel
    && (aiProvider !== "kimi" || textModel)
    && (aiProvider !== "custom" || (aiDisplayName.trim() && normalizedAiBaseUrl))
    && (aiKey.trim() || canReuseAiKey),
  );
  const canLoadAiModels = Boolean(
    !needsHttps && (aiProvider !== "custom" || (aiDisplayName.trim() && normalizedAiBaseUrl))
    && (aiKey.trim() || canReuseAiKey),
  );

  const aiBusy = loadingLogo || aiStatus === "loading" || aiStatus === "saving" || aiModelsLoading;
  const aiDraft = editingConnection || aiStatus === "saving";
  const retryInfo = infoFailed && <button type="button" className="button-secondary" onClick={readAppInfo}>重新读取</button>;

  return (
    <section className="settings-page"
      data-unsaved={aiDraft || undefined}
      data-save-pending={loadingLogo || aiStatus === "saving" || backupStatus === "working" || undefined}>
      <header className="bookmarks-header"><h1>设置</h1></header>
      <nav className="preferences-nav" aria-label="设置分类">
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <Link key={id} {...(id === "ai" ? tip("ai") : {})} to={`/settings#${id}`} aria-current={id === section.id ? "page" : undefined}
            aria-describedby={id === "ai" && aiDraft ? "ai-draft" : undefined}>
            <Icon size={16} aria-hidden="true" />{label}
            {id === "ai" && aiDraft && <span id="ai-draft" aria-hidden="true">{aiStatus === "saving" ? "保存中" : "未保存"}</span>}
          </Link>
        ))}
      </nav>

      <section id={section.id} aria-label={section.label} className="preferences-body">
        {section.id === "general" && <>
          <div className="preference-row">
            <div>
              <h2>外观主题</h2>
              <span role="status" className={saveStatus}>{SAVE_LABEL[saveStatus]}</span>
            </div>
            <div className="preferences-theme" role="radiogroup" aria-label="外观主题">
              {OPTIONS.map(({ value, icon: Icon, label }) => (
                <label key={value}>
                  <input className="sr-only" type="radio" name="theme" value={value} checked={preference === value}
                    disabled={saveStatus === "saving"} onChange={() => void setPreference(value)} />
                  <Icon aria-hidden="true" size={16} />{label}
                </label>
              ))}
            </div>
          </div>
          <div className="preference-row">
            <div>
              <h2>默认浏览器</h2>
              <span role="status" className={browserSaveStatus}>{SAVE_LABEL[browserSaveStatus]}</span>
            </div>
            <select data-tour="browser" aria-label="默认浏览器" title="浏览器不可用时，用系统默认浏览器打开书签" value={browserPreference} disabled={browserSaveStatus === "saving"}
              onChange={(event) => void setBrowserPreference(event.target.value as BrowserPreference)}>
              {BROWSER_OPTIONS.filter(option => !windows || option.value !== "safari").map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <GuideSettings disabled={editingConnection || aiStatus === "saving" || backupStatus === "working"} />
          <div className="preference-row">
            <h2>浏览器书签</h2>
            <Link className="button-secondary" to="/bookmarks?import=1" title="导入 HTML 文件，检查重复和无效链接"><FileInput aria-hidden="true" size={15} />导入书签</Link>
          </div>
        </>}

        {section.id === "language" && !macAppStore && <>
          <div className="preference-row">
            <h2>全局划词与快捷键</h2>
            <Link className="button-secondary" to="/tools/translation#selection">前往翻译<ChevronRight aria-hidden="true" size={15} /></Link>
          </div>
          <details className="preference-help">
            <summary>{windows ? "Windows 取词与隐私" : "辅助功能与剪贴板"}<ChevronDown size={16} aria-hidden="true" /></summary>
            <p>{windows ? "方寸通过 Windows 辅助功能读取选中文字，跳过密码框。仅在 Edge 内置 PDF 和 SumatraPDF 中，可能临时复制选区并尝试还原剪贴板。系统剪贴板历史可能保留选区。" : "方寸用 macOS 辅助功能读取选中文字。读取失败时会临时复制选区，再尝试恢复剪贴板。"}</p>
          </details>
          <details className="preference-help">
            <summary>划词会发送哪些内容？<ChevronDown size={16} aria-hidden="true" /></summary>
            <p>极速翻译和查词只把选中文字发给有道。AI 翻译和查词还会把用到的原句和翻译背景发给所选 AI 服务。</p>
            <p>点图标或按快捷键时发送。开启划词即译或浮窗自动连读后，新选区会自动发送。</p>
          </details>
        </>}

        {section.id === "language" && macAppStore && <div className="preference-row">
          <div><h2>翻译与查词</h2>
            <p>请将文字或截图粘贴到翻译窗口。商店版不读取其他应用中的选区。</p>
            <p>提交翻译时，极速引擎将文字发给有道。AI 引擎将输入和已保存的翻译背景发给所选服务。</p>
          </div>
          <Link className="button-secondary" to="/tools/translation">前往翻译<ChevronRight size={15} aria-hidden="true" /></Link>
        </div>}

        {section.id === "ai" && <>
          <div className="preference-block provider-settings">
            <div className="provider-heading">
              <h2>选择服务商</h2>
              {savedAiConfig?.configured && <span>当前使用 · {savedAiConfig.displayName}</span>}
            </div>
            {savedAiConfig && <FeatureGuide name="ai" skip={editingConnection} />}
            <fieldset className="provider-grid" data-tour="ai-providers" disabled={aiBusy || !savedAiConfig}>
              <legend className="sr-only">服务商</legend>
              {options.map((option) => (
                <label key={option.id} title={option.domain}>
                  <input className="sr-only" type="radio" name="ai-provider" value={option.id} aria-label={option.label}
                    checked={aiPreset === option.id} onChange={() => void selectAiProvider(option.id)} />
                  {option.tone && !option.logo
                    ? <ServiceInitial name={option.label} tone={option.tone} />
                    : <span className="provider-symbol">
                    {option.logo
                      ? <img src={option.logo} alt="" />
                      : option.icon
                      ? <img src={`/provider-icons/${option.icon}.svg`} alt="" />
                      : <SlidersVertical size={21} aria-hidden="true" />}
                  </span>}
                  <span>{option.label}</span>
                  <Check className="provider-check" size={13} strokeWidth={2.6} aria-hidden="true" />
                </label>
              ))}
            </fieldset>
          </div>
          {savedAiConfig && (
            <div className="preference-block provider-connection" onChangeCapture={(event) => {
              if (!(event.target instanceof HTMLInputElement && event.target.type === "password")) rememberConnection();
            }}>
              <div className="provider-heading">
                <h2>{options.find((item) => item.id === aiPreset)?.label} 连接配置</h2>
                {aiProvider === "custom" ? <span>OpenAI 兼容接口</span> : <code>{aiBaseUrl}</code>}
              </div>
              {(aiPreset === "custom" || customCards.some((entry) => entry.card === aiPreset)) &&
                <div className="provider-logo-editor">
                  {logo ? <span className="provider-symbol"><img src={logo} alt="服务图标" /></span> : <>
                    <ServiceInitial name={aiDisplayName} tone={tone} />
                    <div className="provider-colors" role="group" aria-label="图标底色">
                      {iconColors.map((item) => <button key={item.name} type="button" disabled={aiBusy}
                        aria-label={item.name} title={item.name} aria-pressed={tone === item}
                        style={{ backgroundColor: item.background, color: item.color }}
                        onClick={() => {
                          if (selected && !storeIconColor(selected.id, item)) {
                            setAiStatus("error");
                            setAiMessage("无法保存图标底色");
                            return;
                          }
                          if (!selected) rememberConnection();
                          setTone(item);
                        }}>
                        {tone === item && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                      </button>)}
                    </div>
                  </>}
                  <label className="button-secondary">{logo ? "更换图标" : "上传图标"}
                    <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" disabled={aiBusy}
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        setLoadingLogo(true);
                        try { setLogo(await providerLogo(file)); setAiStatus("idle"); setAiMessage("图标待保存"); }
                        catch (error) { setAiStatus("error"); setAiMessage(String(error)); }
                        finally { setLoadingLogo(false); }
                      }} />
                  </label>
                  {logo && <button disabled={aiBusy} className="button-secondary" onClick={() => { setLogo(""); rememberConnection(); setAiStatus("idle"); setAiMessage("图标待保存"); }}>移除图标</button>}
                </div>}
              <fieldset className="preferences-fields" disabled={aiBusy}>
                {aiProvider === "custom" ? <>
                  <label>服务名称<input value={aiDisplayName} placeholder="我的模型网关"
                    onChange={(event) => setAiDisplayName(event.target.value)} /></label>
                  <div>
                    <label htmlFor="ai-base-url">Base URL</label>
                    <input id="ai-base-url" value={aiBaseUrl} placeholder="https://example.com/v1" spellCheck={false}
                      aria-invalid={needsHttps} aria-describedby="ai-url-help"
                      onChange={(event) => { setAiBaseUrl(event.target.value); setAiModels([]); setAiKey(""); }} />
                    <small id="ai-url-help" className={needsHttps ? "error" : undefined} aria-live="polite">
                      {needsHttps ? "远程服务须改用 HTTPS，修改地址后请重新输入密钥。" : "仅 localhost 和本机回环地址可用 HTTP。"}
                    </small>
                  </div>
                </> : null}
                <label>API Key
                  <input data-tour="ai-key" type="password" autoComplete="new-password" value={aiKey}
                    aria-describedby={aiKey ? "key-scope key-switch-hint" : "key-scope"}
                    placeholder={canReuseAiKey ? "留空沿用已保存的密钥" : "输入密钥"}
                    onChange={(event) => setAiKey(event.target.value)} />
                </label>
                <div>
                  <label htmlFor="ai-model">模型</label>
                  <div className="preferences-model">
                    {aiModels.length > 0
                      ? <select id="ai-model" value={aiModel} onChange={(event) => setAiModel(event.target.value)}>
                          {aiModels.map((model) => <option key={model} value={model}>{model}</option>)}
                        </select>
                      : <input id="ai-model" value={aiModel} maxLength={100} placeholder={aiModelsLoading ? "正在读取模型…" : "输入模型 ID"}
                          onChange={(event) => setAiModel(event.target.value)} />}
                    <button type="button" className="button-secondary" disabled={!canLoadAiModels} aria-describedby="key-scope"
                      onClick={() => void loadAiModels()}><ListRestart aria-hidden="true" size={14} />{aiModelsLoading ? "读取中…" : "获取模型"}</button>
                  </div>
                </div>
                {aiProvider === "kimi" ? <div className="preferences-text-model">
                  <span id="text-model-heading">纯文本翻译</span>
                  <div className="preferences-text-choice">
                    <div className="preferences-theme" role="radiogroup" aria-labelledby="text-model-heading">
                      {KIMI_TEXT_MODES.map(([mode, label]) => (
                        <label key={mode}>
                          <input className="sr-only" type="radio" name="kimi-text-mode" value={mode}
                            checked={kimiMode === mode} onChange={() => setKimiMode(mode)} />
                          {label}
                        </label>
                      ))}
                    </div>
                    {kimiMode === "custom"
                      ? <input value={aiTranslationModel} aria-label="自定义纯文本翻译模型" placeholder="输入模型 ID" maxLength={100}
                          list={aiModels.length ? "ai-translation-model-options" : undefined}
                          onChange={(event) => setAiTranslationModel(event.target.value)} />
                      : <strong>{textModel || "请选择主模型"}</strong>}
                    {mainModel && <span>截图翻译、公式识别使用 {mainModel}</span>}
                  </div>
                </div> : <label className="preferences-text-model">文本翻译加速模型（可选）
                  <input value={aiTranslationModel} aria-label="文本翻译加速模型" maxLength={100}
                    list={aiModels.length > 0 ? "ai-translation-model-options" : undefined}
                    placeholder="留空使用主模型"
                    onChange={(event) => setAiTranslationModel(event.target.value)} />
                </label>}
                {aiModels.length > 0 && (
                  <datalist id="ai-translation-model-options">
                    {aiModels.map((model) => <option key={model} value={model} />)}
                  </datalist>
                )}
              </fieldset>
              <p className="provider-key-info">
                <span id="key-scope">获取模型或验证连接时，会向所填服务发送密钥。</span>
                {savedAiConfig && (!selected || selected.id !== savedAiConfig.profileId) &&
                  <span id="save-scope">验证并保存不切换当前服务。</span>}
                {aiKey && <span id="key-switch-hint">切换服务商时会清空本次输入的密钥。</span>}
              </p>
              <details className="preference-help provider-scope">
                <summary>模型与数据使用说明<ChevronDown size={16} aria-hidden="true" /></summary>
                <p>截图翻译和公式识别需要主模型支持图片。文本翻译可选同一服务商的其他模型。</p>
                <p>整理、摘要、翻译和识别会将相关内容发给所选服务商。{windows ? "API Key 由 Windows DPAPI 按当前用户加密，仅保存在本机，不包含在备份中。" : "API Key 保存在 macOS 钥匙串。"}</p>
              </details>
            </div>
          )}
          <div className="preference-row provider-save">
            <div>
              <span className={aiStatus} role={aiStatus === "error" ? "alert" : "status"}>{aiMessage}</span>
            </div>
            <div className="preferences-actions">
              {!savedAiConfig && aiStatus === "error" &&
                <button type="button" className="button-secondary" onClick={() => setAiAttempt((value) => value + 1)}>重新读取</button>}
              {selected && <button type="button" className="icon-button danger" aria-label="删除 AI 服务配置" title={`删除 ${selected.config.displayName}`}
                disabled={aiBusy} onClick={() => void removeAiService()}><Trash2 aria-hidden="true" size={16} /></button>}
              {savedAiConfig && (!selected || selected.id !== savedAiConfig.profileId) &&
                <button type="button" className="button-secondary" disabled={!aiFormComplete || aiBusy}
                  aria-describedby="key-scope save-scope" onClick={() => void saveAiService(false)}>验证并保存</button>}
              {savedAiConfig && <button type="button" className="button-primary" disabled={!aiFormComplete || aiBusy}
                aria-describedby="key-scope" onClick={() => void saveAiService()}>{aiStatus === "saving" ? "处理中…" : "验证并启用"}</button>}
            </div>
          </div>
        </>}

        {section.id === "data" && <>
          <div className="preference-block">
            <div className="preference-row">
              <h2>备份与恢复</h2>
              <div className="preferences-actions">
                <button type="button" className="button-primary" onClick={() => void createBackup()} disabled={backupStatus === "working"}><Archive aria-hidden="true" size={16} />创建数据库备份</button>
                <button type="button" className="button-secondary" onClick={() => void selectBackup()} disabled={backupStatus === "working"}><RotateCcw aria-hidden="true" size={16} />从备份恢复</button>
              </div>
            </div>
            {pendingBackup && <RestoreDialog backup={pendingBackup} busy={backupStatus === "working"}
              onCancel={() => setPendingBackup(null)} onConfirm={() => void restoreBackup()} />}
            {backupMessage && <p role={backupStatus === "error" ? "alert" : "status"} className={backupStatus}>{backupMessage}</p>}
          </div>
          <details className="preference-help">
            <summary>备份包含哪些内容？<ChevronDown size={16} aria-hidden="true" /></summary>
            <BackupCoverage />
            <p>请妥善保管 ZIP 文件。恢复前，方寸会在数据目录中自动备份当前数据库。</p>
          </details>
          <div className="preference-block">
            <h2>本机数据目录</h2>
            <div className="preferences-path">
              <code>{appInfo?.dataLocation ?? (infoFailed ? "无法读取数据目录" : "正在读取…")}</code>
              {retryInfo || <button type="button" className="button-secondary" aria-label="复制数据目录路径"
                disabled={!appInfo?.dataLocation} onClick={() => void copyDataLocation()}>
                {copyStatus === "copied" ? <Check aria-hidden="true" size={14} /> : <Clipboard aria-hidden="true" size={14} />}
                {copyStatus === "copied" ? "已复制" : "复制路径"}
              </button>}
            </div>
            {copyStatus === "error" && <p role="alert" className="error">复制失败，请选中上方的路径手动复制</p>}
            {legacyBackup && <p role="status" className="preferences-legacy">
              本次升级前已在此目录保存旧版数据库 <code>{legacyBackup}</code>。请保留此文件，用 SQLite 工具查看旧日记和待办。
            </p>}
          </div>
        </>}

        {section.id === "about" && <>
          <UpdateSettings version={appInfo?.version} onRetry={infoFailed ? readAppInfo : undefined} />
          <nav className="about-links" aria-label="项目与反馈">
            {([
              ...(!macAppStore ? [[`${PROJECT_URL}/releases`, "版本说明与下载", FileText] as const] : []),
              [PROJECT_URL, "查看源码", Code2],
              [`${PROJECT_URL}/issues/new/choose`, "反馈问题", MessageSquare],
            ] as const).map(([href, title, Icon]) => (
              <a key={href} href={href} aria-describedby={title === "反馈问题" ? "feedback-privacy" : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  setLinkError("");
                  void openExternalUrl(href).catch(() => setLinkError(`无法打开链接，请在浏览器中访问 ${href}`));
                }}>
                <Icon aria-hidden="true" size={17} />{title}
              </a>
            ))}
          </nav>
          <p id="feedback-privacy">GitHub 反馈公开可见。请勿附上个人信息、原文、截图、敏感网址或 API Key。</p>
          <details className="about-privacy">
            <summary>举报不当 AI 内容<ChevronDown size={16} aria-hidden="true" /></summary>
            <p>请点上方「反馈问题」，在 GitHub 新建问题。标题注明「AI 内容举报」，写明使用的功能、服务商和问题类别，用自己的话概述影响即可。</p>
            <p>方寸不会附带输入或生成结果。请勿粘贴不当内容或他人的信息。提交前可随时关闭网页。</p>
          </details>
          <details className="about-privacy">
            <summary>隐私与联网说明<ChevronDown size={16} aria-hidden="true" /></summary>
            <p>书签、提示词和技能保存在本机。删除应用前请先到「数据与恢复」导出备份，备份不含 API Key。</p>
            <p>打开网页、加载网站图标或联网读取资料时会访问相应网站。填写书签和导入 HTML 默认只在本机处理。技能和公式预览中的外部图片点选后才会加载。</p>
            <p>联网补全与 AI 简介可分别选择。访问网站会使用完整链接。确认使用 AI 后，方寸会把域名、网页标题、简介和正文片段发给你确认的服务。网页本身可能包含私密信息。</p>
            <p>翻译和查词会把提交的内容发给有道或已选 AI 服务。AI 处理还可能包含截图、原句或翻译背景，请勿提交机密资料。可在「智能服务」删除已保存的配置。</p>
            <p>简报、论文追踪和额度提醒会访问各自的公开来源。可在首页和提醒设置中关闭自动检查。测速和 IP 查询会让服务方看到当前网络出口。</p>
            {!macAppStore && !windows && <p>检查更新时会连接 GitHub。可在上方关闭自动检查和下载。</p>}
          </details>
          {linkError && <p role="alert" className="error">{linkError}</p>}
        </>}
      </section>
    </section>
  );
}
