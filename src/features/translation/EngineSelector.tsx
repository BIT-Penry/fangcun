import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { AiServiceConfig } from "../../shared/aiService";
import { KIMI_FAST_MODEL, textModelMode } from "../settings/aiPresets";
import type { AppleTranslationStatus } from "./appleTranslation";
import type { TranslationEngine } from "./translationService";

export function EngineSelector({ engine, config, onChange, disabled, dictionary, screenshot, popup, appleStatus }: {
  engine: TranslationEngine;
  config: AiServiceConfig | null;
  onChange: (engine: TranslationEngine) => void;
  disabled?: boolean;
  dictionary?: boolean;
  screenshot?: boolean;
  popup?: boolean;
  appleStatus?: AppleTranslationStatus;
}) {
  const fast = !screenshot && engine === "fast";
  const appleAvailable = !dictionary && !screenshot && Boolean(appleStatus?.available);
  const fastHint = appleAvailable
    ? appleStatus?.status === "installed"
      ? "macOS 系统自带离线翻译，不上传原文"
      : "macOS 系统离线翻译（需先下载语言包）"
    : "无需 API Key";
  const mode = !screenshot && config ? textModelMode(config) : "main";
  const model = mode === "fast" ? `${KIMI_FAST_MODEL}（快速翻译）`
    : mode === "custom" ? `${config?.translationModel}（翻译加速）` : config?.model;

  return (
    <div className="language-engine">
      {screenshot ? <strong>截图翻译</strong> : !dictionary && !popup ? (
        <div className="view-toggle" role="group" aria-label="翻译引擎">
          <button type="button" aria-pressed={fast} className={fast ? "active" : ""} disabled={disabled}
            onClick={() => onChange("fast")}>{appleAvailable ? "系统离线" : "有道极速"}</button>
          <button type="button" aria-pressed={!fast} className={!fast ? "active" : ""} disabled={disabled}
            onClick={() => onChange("ai")}>AI 精译</button>
        </div>
      ) : (
        <select
          aria-label={dictionary ? "查词引擎" : "翻译引擎"}
          disabled={disabled}
          value={engine}
          onChange={(event) => onChange(event.target.value as TranslationEngine)}
        >
          <option value="fast">
            {dictionary ? "极速词典 · 有道" : appleAvailable ? "系统离线" : "极速翻译 · 有道"}
          </option>
          <option value="ai">{dictionary ? "AI 词典" : "AI 精译"}</option>
        </select>
      )}
      {fast ? <span>{fastHint}</span> : config?.configured ? <span>{config.displayName} · {model}</span>
        : (dictionary || popup) && <span>尚未配置 AI 服务</span>}
      {!popup && (
        <Link to="/settings#ai">
          {config?.configured ? "更换 AI 服务" : screenshot ? "前往配置" : "配置 AI 服务"}<ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
