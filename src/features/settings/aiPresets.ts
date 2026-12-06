import type { AiProviderId, AiServiceConfig } from "../../shared/aiService";

export const AI_PRESETS: readonly {
  id: string; provider: AiProviderId; label: string; domain: string;
  baseUrl: string; model: string; icon?: string;
}[] = [
  { id: "custom", provider: "custom", label: "自定义", domain: "手动填写接口地址与 API Key", baseUrl: "", model: "" },
  { id: "deepseek", provider: "deepseek", label: "DeepSeek", domain: "platform.deepseek.com", baseUrl: "https://api.deepseek.com", model: "deepseek-v4-flash", icon: "deepseek" },
  { id: "kimi", provider: "kimi", label: "Kimi", domain: "platform.moonshot.cn", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k3", icon: "kimi" },
  { id: "qwen", provider: "custom", label: "Qwen", domain: "bailian.console.aliyun.com", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "", icon: "qwen" },
  { id: "minimax", provider: "custom", label: "MiniMax", domain: "platform.minimaxi.com", baseUrl: "https://api.minimaxi.com/v1", model: "", icon: "minimax" },
  { id: "glm", provider: "custom", label: "GLM", domain: "bigmodel.cn", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "", icon: "zhipu" },
  { id: "mimo", provider: "custom", label: "Xiaomi MiMo", domain: "platform.xiaomimimo.com", baseUrl: "https://api.xiaomimimo.com/v1", model: "", icon: "xiaomimimo" },
  { id: "volcengine", provider: "custom", label: "火山引擎", domain: "volcengine.com", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "", icon: "volcengine" },
];

export function presetForConfig(config: AiServiceConfig): string {
  if (config.provider === "deepseek" || config.provider === "kimi") return config.provider;
  if (config.provider === "custom") {
    const url = config.baseUrl.replace(/\/$/, "");
    return AI_PRESETS.find((preset) => preset.id !== "custom" && preset.provider === "custom"
      && preset.baseUrl === url && preset.label === config.displayName)?.id ?? "custom";
  }
  return "custom";
}
