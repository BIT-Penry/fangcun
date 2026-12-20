import { Channel, invoke } from "@tauri-apps/api/core";

export type AiProviderId = "deepseek" | "kimi" | "openai" | "custom";

export interface AiServiceConfig {
  configured: boolean;
  provider: AiProviderId;
  displayName: string;
  baseUrl: string;
  model: string;
  translationModel?: string;
}

export interface AiSettings extends AiServiceConfig {
  profileId?: string | null;
  profiles?: Record<string, AiServiceConfig>;
}

export interface AiServiceInput {
  profileId: string;
  activate: boolean;
  provider: AiProviderId;
  displayName: string;
  baseUrl: string;
  model: string;
  translationModel?: string;
  apiKey: string;
}

export interface AiModelListInput {
  profileId?: string;
  provider: AiProviderId;
  displayName: string;
  baseUrl: string;
  apiKey: string;
}

export interface FormattedPromptContent {
  content: string;
}

export interface RecognizedFormula {
  latex: string;
}

export function getAiServiceConfig(includeProfiles = false): Promise<AiSettings> {
  return invoke<AiSettings>("get_ai_service_config", { includeProfiles });
}

export function saveAiServiceConfig({ profileId, activate, ...input }: AiServiceInput): Promise<AiSettings> {
  return invoke("save_ai_service_config", { input, profileId, activate });
}

export function listAiModels({ profileId, ...input }: AiModelListInput): Promise<string[]> {
  return invoke<string[]>("list_ai_models", { input, profileId });
}

export function deleteAiServiceConfig(profileId: string): Promise<AiSettings> {
  return invoke("delete_ai_service_config", { profileId });
}

export function formatPromptContent(content: string, recipient: { name: string; endpoint: string }): Promise<FormattedPromptContent> {
  return invoke<FormattedPromptContent>("format_prompt_content", { content, recipient });
}

export interface SkillAiRecipient {
  name: string;
  endpoint: string;
}

export function formatSkillContent(content: string, recipient: SkillAiRecipient): Promise<FormattedPromptContent> {
  return invoke<FormattedPromptContent>("format_skill_content", { content, recipient });
}

export function generateSkillDescription(name: string, content: string, recipient: SkillAiRecipient): Promise<{ description: string }> {
  return invoke<{ description: string }>("generate_skill_description", { name, content, recipient });
}

export interface ColorScheme {
  name: string;
  colors: string[];
}

export function generateColorPalettes(request: string, count: number, reference: string[], onPreview?: (rows: ColorScheme[]) => void) {
  const updates = onPreview && new Channel<ColorScheme[]>(onPreview);
  return invoke<ColorScheme[]>("generate_color_palettes", { request, count, reference, updates });
}

export interface SkillTagSuggestionInput {
  id: string;
  name: string;
  description: string;
  content: string;
}

export function generateSkillTags(skills: SkillTagSuggestionInput[], existingTags: string[], recipient: SkillAiRecipient): Promise<{
  skills: Array<{ id: string; tags: string[] }>;
}> {
  return invoke("generate_skill_tags", { skills, existingTags, recipient });
}

export function recognizeFormula(imageDataUrl: string): Promise<RecognizedFormula> {
  return invoke<RecognizedFormula>("recognize_formula", { imageDataUrl });
}
