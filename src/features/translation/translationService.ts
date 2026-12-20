import { Channel, invoke } from "@tauri-apps/api/core";

export const getTranslationBackground = () => invoke<string>("get_translation_background");
export const saveTranslationBackground = (background: string, expected?: string) =>
  invoke<void>("save_translation_background", { background, expected });

export type TranslationTarget = "zh" | "en";
export type TranslationEngine = "ai" | "fast";
export type SelectionTriggerMode = "pill" | "instant";
export interface ShortcutStatus {
  supported: boolean;
  enabled: boolean;
  accessibilityGranted: boolean;
}
export interface SelectionBarPreferences {
  enabled: boolean;
  triggerMode: SelectionTriggerMode;
  unwrapPdf: boolean;
  engine?: TranslationEngine;
}
export interface TranslationSelection { id: number; text: string; message: string; dictionary?: boolean }

export function startTranslation(
  text: string,
  target: TranslationTarget,
  onDelta: (text: string) => void,
  imageDataUrl?: string,
  dictionaryContext?: string,
  engine?: TranslationEngine,
) {
  const requestId = crypto.randomUUID();
  const updates = new Channel<string>();
  updates.onmessage = onDelta;
  return {
    result: invoke<string>("translate_text", {
      text,
      target,
      requestId,
      updates,
      imageDataUrl,
      dictionaryContext,
      ...(engine ? { engine } : {}),
    }),
    cancel: () => invoke<void>("cancel_translation", { requestId }),
  };
}

export const getShortcutStatus = () => invoke<ShortcutStatus>("translation_shortcut_status");
export const setShortcutEnabled = (enabled: boolean) => invoke<ShortcutStatus>("set_translation_shortcut", { enabled });
export const requestAccessibility = () => invoke<boolean>("request_translation_accessibility");
export const openTranslationPopup = () => invoke<void>("open_translation_popup");
export const getTranslationSelection = () => invoke<TranslationSelection>("get_translation_selection");
export const getSelectionBarPreferences = () => invoke<SelectionBarPreferences>("get_selection_bar_preferences");
export const setSelectionBarPreferences = (prefs: SelectionBarPreferences) =>
  invoke<SelectionBarPreferences>("set_selection_bar_preferences", {
    enabled: prefs.enabled,
    triggerMode: prefs.triggerMode,
    unwrapPdf: prefs.unwrapPdf,
    ...(prefs.engine ? { engine: prefs.engine } : {}),
  });
export const saveSelectionVocabulary = (term: string, definition: string, context = "") =>
  invoke<boolean>("save_selection_vocabulary", { term, definition, context });
