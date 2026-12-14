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

export interface AiServiceInput {
  provider: AiProviderId;
  displayName: string;
  baseUrl: string;
  model: string;
  translationModel?: string;
  apiKey: string;
}

export interface AiModelListInput {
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

export function getAiServiceConfig(): Promise<AiServiceConfig> {
  return invoke<AiServiceConfig>("get_ai_service_config");
}

export function saveAiServiceConfig(input: AiServiceInput): Promise<void> {
  return invoke("save_ai_service_config", { input });
}

export function listAiModels(input: AiModelListInput): Promise<string[]> {
  return invoke<string[]>("list_ai_models", { input });
}

export function deleteAiServiceConfig(): Promise<void> {
  return invoke("delete_ai_service_config");
}

export function formatPromptContent(content: string): Promise<FormattedPromptContent> {
  return invoke<FormattedPromptContent>("format_prompt_content", { content });
}

export function formatSkillContent(content: string): Promise<FormattedPromptContent> {
  return invoke<FormattedPromptContent>("format_skill_content", { content });
}

export function generateSkillDescription(name: string, content: string): Promise<{ description: string }> {
  return invoke<{ description: string }>("generate_skill_description", { name, content });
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

export function generateSkillTags(skills: SkillTagSuggestionInput[], existingTags: string[] = []): Promise<{
  skills: Array<{ id: string; tags: string[] }>;
}> {
  return invoke("generate_skill_tags", { skills, existingTags });
}

export function recognizeFormula(imageDataUrl: string): Promise<RecognizedFormula> {
  return invoke<RecognizedFormula>("recognize_formula", { imageDataUrl });
}
