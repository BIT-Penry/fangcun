import { useEffect, useState } from "react";
import { Archive, Check, Clipboard, Database, ExternalLink, FileInput, Globe2, Info, KeyRound, ListRestart, Monitor, Moon, Palette, RotateCcw, SlidersHorizontal, Sparkles, Sun, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useBrowserPreference } from "../../app/browser/BrowserPreferenceProvider";
import { useTheme } from "../../app/theme/ThemeProvider";
import type { ThemePreference } from "../../app/theme/theme";
import { useBackupService } from "./BackupContext";
import { openExternalUrl } from "../../shared/openExternal";
import type { BrowserPreference } from "../../shared/openExternal";
import { deleteAiServiceConfig, getAiServiceConfig, listAiModels, saveAiServiceConfig, type AiProviderId, type AiServiceConfig } from "../../shared/aiService";
import { AI_PRESETS, presetForConfig } from "./aiPresets";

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
  const { preference, setPreference, saveStatus } = useTheme();
  const { preference: browserPreference, setPreference: setBrowserPreference, saveStatus: browserSaveStatus } = useBrowserPreference();
  const backupService = useBackupService();
  const [appInfo, setAppInfo] = useState<{ version: string; dataLocation: string } | null>(null);
  const [pathCopied, setPathCopied] = useState(false);
  const [backupStatus, setBackupStatus] = useState<"idle" | "working" | "success" | "error">("idle");
  const [backupMessage, setBackupMessage] = useState("");
  const [aiProvider, setAiProvider] = useState<AiProviderId>("deepseek");
  const [aiPreset, setAiPreset] = useState("deepseek");
  const [aiDisplayName, setAiDisplayName] = useState("DeepSeek");
  const [aiBaseUrl, setAiBaseUrl] = useState("https://api.deepseek.com");
  const [aiModel, setAiModel] = useState("deepseek-v4-flash");
  const [aiTranslationModel, setAiTranslationModel] = useState("");
  const [aiKey, setAiKey] = useState("");
  const [savedAiConfig, setSavedAiConfig] = useState<AiServiceConfig | null>(null);
  const [aiStatus, setAiStatus] = useState<"loading" | "idle" | "saving" | "saved" | "error">("loading");
  const [aiMessage, setAiMessage] = useState("正在检查钥匙串…");
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [aiModelsLoading, setAiModelsLoading] = useState(false);

  useEffect(() => {
    void backupService.getAppInfo().then(setAppInfo).catch(() => setAppInfo(null));
    void getAiServiceConfig()
      .then((config) => {
        setSavedAiConfig(config);
        setAiProvider(config.provider);
        setAiPreset(presetForConfig(config));
        setAiDisplayName(config.displayName);
        setAiBaseUrl(config.baseUrl);
        setAiModel(config.model);
        setAiTranslationModel(config.translationModel ?? "");
        setAiStatus("idle");
        setAiMessage(config.configured ? `${config.displayName} 已启用，API Key 保存在 macOS 钥匙串` : "尚未配置 AI 服务");
      })
      .catch(() => {
        setAiStatus("error");
        setAiMessage("无法读取 macOS 钥匙串");
      });
  }, [backupService]);

  const selectAiProvider = (id: string) => {
    const option = AI_PRESETS.find((candidate) => candidate.id === id)!;
    const saved = savedAiConfig?.configured && presetForConfig(savedAiConfig) === id ? savedAiConfig : null;
    setAiPreset(id);
    setAiProvider(saved?.provider ?? option.provider);
    setAiDisplayName(saved?.displayName ?? (id === "custom" ? "" : option.label));
    setAiBaseUrl(saved?.baseUrl ?? option.baseUrl);
    setAiModel(saved?.model ?? option.model);
    setAiTranslationModel(saved?.translationModel ?? "");
    setAiKey("");
    setAiModels([]);
    setAiStatus("idle");
    setAiMessage(saved
      ? `${saved.displayName} 已保存；可修改模型后重新验证`
      : "输入该服务的 API Key 后验证并启用");
  };

  const loadAiModels = async () => {
    setAiModelsLoading(true);
    setAiStatus("idle");
    setAiMessage(`正在读取${aiDisplayName || "自定义服务"}的模型…`);
    try {
      const models = await listAiModels({ provider: aiProvider, displayName: aiDisplayName, baseUrl: aiBaseUrl, apiKey: aiKey });
      setAiModels(models);
      if (!models.includes(aiModel.trim())) setAiModel(models[0]);
      setAiMessage(`已读取 ${models.length} 个可用模型`);
    } catch (error) {
      setAiStatus("error");
      setAiMessage(`${error instanceof Error ? error.message : String(error)}；仍可手动输入模型 ID`);
    } finally {
      setAiModelsLoading(false);
    }
  };

  const saveAiService = async () => {
    setAiStatus("saving");
    setAiMessage(`正在验证${aiDisplayName || "自定义服务"}连接…`);
    try {
      const trimmedFastModel = aiTranslationModel.trim();
      const payload = {
        provider: aiProvider,
        displayName: aiDisplayName,
        baseUrl: aiBaseUrl,
        model: aiModel,
        apiKey: aiKey,
        ...(trimmedFastModel || savedAiConfig?.translationModel ? { translationModel: trimmedFastModel } : {}),
      };
      await saveAiServiceConfig(payload);
      const displayName = aiDisplayName.trim();
      const config: AiServiceConfig = {
        configured: true,
        provider: aiProvider,
        displayName,
        baseUrl: aiBaseUrl.trim().replace(/\/$/, ""),
        model: aiModel.trim(),
        ...(trimmedFastModel ? { translationModel: trimmedFastModel } : {}),
      };
      setSavedAiConfig(config);
      setAiKey("");
      setAiStatus("saved");
      setAiMessage(`连接成功，已启用 ${displayName}`);
    } catch (error) {
      setAiStatus("error");
      setAiMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const removeAiService = async () => {
    if (!window.confirm("删除已保存的 AI 服务和 API Key？之后将无法使用智能整理和公式识别。")) return;
    setAiStatus("saving");
    setAiMessage("正在删除 AI 配置…");
    try {
      await deleteAiServiceConfig();
      setSavedAiConfig((current) => current ? { ...current, configured: false } : null);
      setAiStatus("idle");
      setAiMessage("已从 macOS 钥匙串删除 AI 配置");
    } catch (error) {
      setAiStatus("error");
      setAiMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const copyDataLocation = async () => {
    if (!appInfo?.dataLocation) return;
    try {
      await navigator.clipboard.writeText(appInfo.dataLocation);
      setPathCopied(true);
      window.setTimeout(() => setPathCopied(false), 1800);
    } catch { /* clipboard optional */ }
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
    } catch {
      setBackupStatus("error");
      setBackupMessage("创建备份失败，请确认目标位置可写后重试");
    }
  };

  const restoreBackup = async () => {
    if (!window.confirm("恢复会用备份内容替换当前资料。方寸会先自动保存当前数据库，再重新打开应用。是否继续？")) return;
    setBackupStatus("working");
    setBackupMessage("正在校验备份并保存当前资料…");
    try {
      const safetyName = await backupService.restoreBackup();
      if (!safetyName) {
        setBackupStatus("idle");
        setBackupMessage("");
      }
    } catch (error) {
      setBackupStatus("error");
      setBackupMessage(error instanceof Error ? error.message : "恢复失败，当前资料未被替换");
    }
  };

  const normalizedAiBaseUrl = aiBaseUrl.trim().replace(/\/$/, "");
  const canReuseAiKey = Boolean(
    savedAiConfig?.configured
    && savedAiConfig.provider === aiProvider
    && savedAiConfig.baseUrl === normalizedAiBaseUrl,
  );
  const aiFormComplete = Boolean(
    aiModel.trim()
    && (aiProvider !== "custom" || (aiDisplayName.trim() && normalizedAiBaseUrl))
    && (aiKey.trim() || canReuseAiKey),
  );
  const canLoadAiModels = Boolean(
    (aiProvider !== "custom" || (aiDisplayName.trim() && normalizedAiBaseUrl))
    && (aiKey.trim() || canReuseAiKey),
  );

  return (
    <section className="settings-page">
      <header className="bookmarks-header settings-page-header">
        <div><h1>设置</h1><p className="page-description">调整使用偏好，管理智能服务与本地数据。</p></div>
      </header>

      <div className="settings-sections">
        <section className="settings-section">
          <header className="settings-section-heading">
            <span className="settings-section-icon"><Palette aria-hidden="true" size={17} /></span>
            <div><h2>外观与偏好</h2><p>选择显示方式和书签打开位置。</p></div>
          </header>
          <div className="settings-panel">
            <div className="settings-block">
              <header><div><h3>主题</h3><p>在系统、浅色和深色外观之间切换。</p></div><span role="status" className={`save-status ${saveStatus}`}>{saveStatus === "saving" && "保存中…"}{saveStatus === "saved" && "已保存"}{saveStatus === "error" && "保存失败"}</span></header>
              <div className="theme-options">
                {OPTIONS.map((option) => {
                  const Icon = option.icon;
                  return <label key={option.value} className={preference === option.value ? "theme-option active" : "theme-option"}>
                    <input type="radio" name="theme" value={option.value} checked={preference === option.value} disabled={saveStatus === "saving"} onChange={() => void setPreference(option.value)} />
                    <Icon aria-hidden="true" size={18} /><span>{option.label}</span>
                  </label>;
                })}
              </div>
            </div>
            <div className="settings-rule" />
            <div className="settings-block browser-card">
              <header>
                <div><h3>默认浏览器</h3><p>用于打开书签中的网页。</p></div>
                <span role="status" className={`save-status ${browserSaveStatus}`}>
                  {browserSaveStatus === "saving" && "保存中…"}
                  {browserSaveStatus === "saved" && "已保存"}
                  {browserSaveStatus === "error" && "保存失败"}
                </span>
              </header>
              <div className="browser-preference-row">
                <Globe2 aria-hidden="true" size={18} />
                <div><strong>书签打开方式</strong><span>指定浏览器不可用时，自动使用系统默认浏览器。</span></div>
                <select aria-label="默认浏览器" value={browserPreference} disabled={browserSaveStatus === "saving"}
                  onChange={(event) => void setBrowserPreference(event.target.value as BrowserPreference)}>
                  {BROWSER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </div>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <header className="settings-section-heading">
            <span className="settings-section-icon"><Sparkles aria-hidden="true" size={17} /></span>
            <div><h2>智能服务</h2><p>用于每日简报摘要、书签整理、划词翻译、技能分类与公式识别。</p></div>
          </header>
          <div className="settings-panel ai-service-card">
            <div className="settings-block">
              <header>
                <div><h3>AI 服务</h3><p>选择服务商，连接你自己的模型。</p></div>
                <span className={savedAiConfig?.configured ? "ai-service-badge configured" : "ai-service-badge"}>
                  <Sparkles aria-hidden="true" size={12} />{savedAiConfig?.configured ? `已启用 ${savedAiConfig.displayName}` : "未配置"}
                </span>
              </header>
              <div className="ai-provider-options" role="radiogroup" aria-label="AI 服务">
                {AI_PRESETS.map((option) => <button key={option.id} type="button" role="radio"
                  aria-checked={aiPreset === option.id} className={aiPreset === option.id ? "ai-provider-option active" : "ai-provider-option"}
                  disabled={aiStatus === "saving" || aiStatus === "loading" || aiModelsLoading} onClick={() => selectAiProvider(option.id)}>
                  <span className="ai-provider-icon" aria-hidden="true">{option.icon ? <img src={`/provider-icons/${option.icon}.svg`} alt="" /> : <SlidersHorizontal size={21} />}</span>
                  <span className="ai-provider-copy"><strong>{option.label}</strong><span>{option.domain}</span></span>
                  {aiPreset === option.id && <Check className="ai-provider-check" size={15} aria-hidden="true" />}
                </button>)}
              </div>
              <div className="ai-connection-heading"><strong>{aiPreset === "custom" ? "连接配置" : `${AI_PRESETS.find((option) => option.id === aiPreset)?.label} 连接配置`}</strong><span>OpenAI 兼容接口</span></div>
              <div className="ai-service-fields">
                {aiProvider === "custom" && <>
                  <label>服务名称<input value={aiDisplayName} placeholder="例如：我的模型网关" disabled={aiStatus === "saving"}
                    onChange={(event) => setAiDisplayName(event.target.value)} /></label>
                  <label>Base URL<input value={aiBaseUrl} placeholder="https://example.com/v1" disabled={aiStatus === "saving"}
                    onChange={(event) => { setAiBaseUrl(event.target.value); setAiModels([]); }} /></label>
                </>}
                <label>模型<div className="ai-model-field">{aiModels.length > 0
                  ? <select aria-label="模型" value={aiModel} disabled={aiStatus === "saving" || aiModelsLoading}
                    onChange={(event) => setAiModel(event.target.value)}>
                    {aiModels.map((model) => <option key={model} value={model}>{model}</option>)}
                  </select>
                  : <input value={aiModel} aria-label="模型"
                    placeholder={aiModelsLoading ? "正在读取模型…" : "输入模型 ID"} disabled={aiStatus === "saving" || aiModelsLoading}
                    onChange={(event) => setAiModel(event.target.value)} />}
                  <button type="button" className="button-secondary" disabled={!canLoadAiModels || aiStatus === "saving" || aiModelsLoading}
                    onClick={() => void loadAiModels()}><ListRestart aria-hidden="true" size={14} />{aiModelsLoading ? "读取中…" : "获取模型"}</button></div>
                </label>
                <label>文本翻译加速模型（可选）
                  <input
                    value={aiTranslationModel}
                    aria-label="文本翻译加速模型"
                    list={aiModels.length > 0 ? "ai-translation-model-options" : undefined}
                    placeholder="留空跟随主模型；可填同网关轻量模型（如 gpt-4o-mini / deepseek-v3）"
                    disabled={aiStatus === "saving" || aiModelsLoading}
                    onChange={(event) => setAiTranslationModel(event.target.value)}
                  />
                  {aiModels.length > 0 && (
                    <datalist id="ai-translation-model-options">
                      {aiModels.map((model) => <option key={model} value={model} />)}
                    </datalist>
                  )}
                </label>
                <label>API Key<input type="password" autoComplete="new-password" value={aiKey}
                  placeholder={canReuseAiKey ? "留空则继续使用已保存的 Key" : "输入该服务的 API Key"}
                  disabled={aiStatus === "saving"} onChange={(event) => setAiKey(event.target.value)} /></label>
              </div>
              <div className="ai-service-actions">
                <KeyRound aria-hidden="true" size={17} />
                <p role="status" className={`ai-service-message ${aiStatus}`}>{aiMessage}</p>
                <button type="button" className="button-primary" disabled={!aiFormComplete || aiStatus === "saving"}
                  onClick={() => void saveAiService()}>{aiStatus === "saving" ? "验证中…" : "验证并启用"}</button>
                {savedAiConfig?.configured && <button type="button" className="icon-button danger" aria-label="删除 AI 服务配置"
                  disabled={aiStatus === "saving"} onClick={() => void removeAiService()}><Trash2 aria-hidden="true" size={15} /></button>}
              </div>
              <p className="settings-note">内置服务使用官方接口，自定义项支持 OpenAI 兼容 API。文本翻译加速模型仅用于划词与纯文本翻译；公式识别与截图翻译仍使用上方主模型，仅在你主动操作后发送图片。API Key 只保存在系统钥匙串。</p>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <header className="settings-section-heading">
            <span className="settings-section-icon"><Database aria-hidden="true" size={17} /></span>
            <div><h2>数据管理</h2><p>备份资料，或导入浏览器书签。</p></div>
          </header>
          <div className="settings-panel data-card">
            <div className="settings-block">
              <header><div><h3>备份与恢复</h3><p>保存完整数据快照，需要时可恢复。</p></div></header>
              <div className="data-location">
                <span>数据位置</span>
                <div className="data-location-row">
                  <code title={appInfo?.dataLocation ?? ""}>{appInfo?.dataLocation ?? "正在读取…"}</code>
                  <button
                    type="button"
                    className="button-secondary data-copy-button"
                    aria-label="复制数据目录路径"
                    disabled={!appInfo?.dataLocation}
                    onClick={() => void copyDataLocation()}
                  >
                    {pathCopied ? <Check aria-hidden="true" size={14} /> : <Clipboard aria-hidden="true" size={14} />}
                    {pathCopied ? "已复制" : "复制路径"}
                  </button>
                </div>
              </div>
              <div className="settings-actions">
                <button type="button" className="button-primary" onClick={() => void createBackup()} disabled={backupStatus === "working"}><Archive aria-hidden="true" size={16} />创建完整备份</button>
                <button type="button" className="button-secondary" onClick={() => void restoreBackup()} disabled={backupStatus === "working"}><RotateCcw aria-hidden="true" size={16} />从备份恢复</button>
              </div>
              {backupMessage && <p role="status" className={`backup-message ${backupStatus}`}>{backupMessage}</p>}
              <p className="settings-note">备份为 ZIP 文件，包含一致性的 SQLite 快照和格式清单；恢复前会自动保留当前数据库。</p>
            </div>
            <div className="settings-rule" />
            <div className="settings-link-row">
              <FileInput aria-hidden="true" size={19} />
              <div><h3>浏览器书签</h3><p>支持 Chrome、Safari、Edge 和 Firefox 导出的 Bookmark HTML。</p></div>
              <Link className="button-secondary" to="/bookmarks">导入书签</Link>
            </div>
          </div>
        </section>

        <section className="settings-section settings-about-section">
          <header className="settings-section-heading">
            <span className="settings-section-icon"><Info aria-hidden="true" size={17} /></span>
            <div><h2>关于方寸</h2><p>版本信息与项目地址。</p></div>
          </header>
          <div className="settings-panel">
            <div className="settings-link-row settings-about-row">
              <div className="app-monogram">方</div>
              <div><h3>方寸</h3><p>版本 {appInfo?.version ?? "0.1.0"}，本地优先，不含账号与遥测。</p></div>
              <a className="button-secondary" href="https://github.com/BIT-Penry/fangcun"
                onClick={(event) => { event.preventDefault(); void openExternalUrl(event.currentTarget.href); }}>
                查看源码 <ExternalLink aria-hidden="true" size={13} />
              </a>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
}
