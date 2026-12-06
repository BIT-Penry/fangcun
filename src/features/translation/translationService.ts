import { Channel, invoke } from "@tauri-apps/api/core";

export const getTranslationBackground = () => invoke<string>("get_translation_background");
export const saveTranslationBackground = (background: string) => invoke<void>("save_translation_background", { background });

export type TranslationTarget = "zh" | "en";
export interface ShortcutStatus {
  supported: boolean;
  enabled: boolean;
  accessibilityGranted: boolean;
}
export interface TranslationSelection { id: number; text: string; message: string; dictionary?: boolean }

export function startTranslation(text: string, target: TranslationTarget, onDelta: (text: string) => void, imageDataUrl?: string, dictionaryContext?: string) {
  const requestId = crypto.randomUUID();
  const updates = new Channel<string>();
  updates.onmessage = onDelta;
  return {
    result: invoke<string>("translate_text", { text, target, requestId, updates, imageDataUrl, dictionaryContext }),
    cancel: () => invoke<void>("cancel_translation", { requestId }),
  };
}

export const getShortcutStatus = () => invoke<ShortcutStatus>("translation_shortcut_status");
export const setShortcutEnabled = (enabled: boolean) => invoke<ShortcutStatus>("set_translation_shortcut", { enabled });
export const requestAccessibility = () => invoke<boolean>("request_translation_accessibility");
export const openTranslationPopup = () => invoke<void>("open_translation_popup");
export const getTranslationSelection = () => invoke<TranslationSelection>("get_translation_selection");
