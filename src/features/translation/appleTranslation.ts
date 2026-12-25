import { invoke } from "@tauri-apps/api/core";
import type { TranslationTarget } from "./translationService";

export type AppleTranslationAvailability = "installed" | "supported" | "unsupported";

export interface AppleTranslationStatus {
  available: boolean;
  status: AppleTranslationAvailability;
  engineLabel: "系统离线" | "极速翻译";
}

export const UNSUPPORTED_APPLE_TRANSLATION_STATUS: AppleTranslationStatus = {
  available: false,
  status: "unsupported",
  engineLabel: "极速翻译",
};

export const APPLE_DOWNLOAD_REQUIRED_PREFIX = "系统离线语言包尚未下载";
export const APPLE_DOWNLOAD_INCOMPLETE_ERROR =
  "系统离线语言包尚未安装完成，可在系统设置下载或改用 AI 精译";
export const APPLE_UNSUPPORTED_ERROR =
  "当前系统不支持离线语言包下载，可改用 AI 精译";

export function isAppleDownloadRequiredError(message: string): boolean {
  return message.includes(APPLE_DOWNLOAD_REQUIRED_PREFIX);
}

export function normalizeAppleAvailability(raw: unknown): AppleTranslationAvailability {
  if (raw === "installed" || raw === "supported" || raw === "unsupported") {
    return raw;
  }
  return "unsupported";
}

export function appleStatusFromAvailability(
  status: AppleTranslationAvailability,
): AppleTranslationStatus {
  const available = status === "installed" || status === "supported";
  return {
    available,
    status,
    engineLabel: available ? "系统离线" : "极速翻译",
  };
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getAppleTranslationStatus(
  target: TranslationTarget,
): Promise<AppleTranslationStatus> {
  if (!isTauriRuntime()) return UNSUPPORTED_APPLE_TRANSLATION_STATUS;
  try {
    const raw = await invoke<unknown>("apple_translation_status", { target });
    if (!raw || typeof raw !== "object") return UNSUPPORTED_APPLE_TRANSLATION_STATUS;
    const candidate = raw as Partial<AppleTranslationStatus>;
    const status = normalizeAppleAvailability(candidate.status);
    const available = typeof candidate.available === "boolean"
      ? candidate.available && status !== "unsupported"
      : status !== "unsupported";
    const engineLabel = candidate.engineLabel === "系统离线" || candidate.engineLabel === "极速翻译"
      ? candidate.engineLabel
      : available ? "系统离线" : "极速翻译";
    return { available, status, engineLabel };
  } catch {
    return UNSUPPORTED_APPLE_TRANSLATION_STATUS;
  }
}

export async function prepareAppleTranslation(
  target: TranslationTarget,
): Promise<AppleTranslationAvailability> {
  const raw = await invoke<unknown>("prepare_apple_translation", { target });
  return normalizeAppleAvailability(raw);
}
