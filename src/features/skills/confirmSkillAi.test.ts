import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatSkillContent, generateSkillDescription, generateSkillTags } from "../../shared/aiService";
import { confirmSkillAi } from "./confirmSkillAi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const config = { configured: true, displayName: "示例服务", baseUrl: "https://model.example:8432/version-one" };
const recipient = { name: config.displayName, endpoint: config.baseUrl };

beforeEach(() => {
  vi.mocked(invoke).mockResolvedValue(config);
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ["formatting", /完整正文/],
  ["describing", /名称.*12,000 字/],
  ["tagging", /名称.*简介.*1,500 字.*当前技能.*标签/],
  ["import", /3 个技能.*名称.*简介.*1,500 字.*本地技能库.*标签/],
] as const)("explains the destination, charge and scope before %s", async (kind, scope) => {
  expect(await confirmSkillAi(kind, () => true, 3)).toEqual(recipient);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("get_ai_service_config", { includeProfiles: false });
  const message = vi.mocked(window.confirm).mock.calls[0][0];
  expect(message).toContain("示例服务（model.example:8432）");
  expect(message).toMatch(scope);
  expect(message).toContain("收费");
  expect(message).not.toContain("version-one");
});

it("does not offer a stale or unusable destination", async () => {
  expect(await confirmSkillAi("formatting", () => false)).toBeNull();
  vi.mocked(invoke).mockResolvedValueOnce({ ...config, configured: false });
  await expect(confirmSkillAi("describing", () => true)).rejects.toThrow("配置 AI 服务");
  vi.mocked(invoke).mockResolvedValueOnce({ ...config, baseUrl: "broken" });
  await expect(confirmSkillAi("tagging", () => true)).rejects.toThrow("检查设置");
  expect(window.confirm).not.toHaveBeenCalled();
});

it("rejects cancellation and approval that arrives after an edit", async () => {
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  expect(await confirmSkillAi("formatting", () => true)).toBeNull();
  let current = true;
  vi.mocked(window.confirm).mockImplementationOnce(() => { current = false; return true; });
  expect(await confirmSkillAi("describing", () => current)).toBeNull();
});

it("includes the approved service and the full endpoint in every skill command", async () => {
  const skills = [{ id: "0", name: "示例", description: "描述", content: "# 正文" }];
  await formatSkillContent("# 正文", recipient);
  await generateSkillDescription("示例", "# 正文", recipient);
  await generateSkillTags(skills, ["已有"], recipient);
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["format_skill_content", { content: "# 正文", recipient }],
    ["generate_skill_description", { name: "示例", content: "# 正文", recipient }],
    ["generate_skill_tags", { skills, existingTags: ["已有"], recipient }],
  ]);
});
