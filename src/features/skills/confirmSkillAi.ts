import { getAiServiceConfig, type SkillAiRecipient } from "../../shared/aiService";
import { confirmAction } from "../../shared/confirmAction";

type SkillAiAction = "formatting" | "describing" | "tagging" | "import";

export async function confirmSkillAi(
  action: SkillAiAction,
  isCurrent: () => boolean,
  count = 1,
): Promise<SkillAiRecipient | null> {
  const service = await getAiServiceConfig();
  if (!isCurrent()) return null;
  if (!service.configured) throw new Error("请先在设置中配置 AI 服务");
  const recipient = { name: service.displayName, endpoint: service.baseUrl };
  let host: string;
  try {
    host = new URL(recipient.endpoint).host;
  } catch {
    throw new Error("无法确认 AI 服务地址，请检查设置");
  }
  if (!recipient.name.trim() || !host) throw new Error("无法确认 AI 服务，请检查设置");
  const scope = {
    formatting: "校正格式会发送 SKILL.md 完整正文。",
    describing: "生成简介会发送技能名称和正文前 12,000 字。",
    tagging: "推荐标签会发送名称前 100 字、简介前 300 字、正文前 1,500 字和当前技能的前 100 个标签。",
    import: `为 ${count} 个技能推荐标签会发送每项的名称前 100 字、简介前 300 字、正文前 1,500 字和本地技能库的前 100 个标签。取消后暂不导入。`,
  }[action];
  const approved = await confirmAction(
    `确认发送给 ${recipient.name}（${host}）？\n${scope}\n请先移除敏感内容。服务商可能按用量收费。`,
  );
  return approved && isCurrent() ? recipient : null;
}
