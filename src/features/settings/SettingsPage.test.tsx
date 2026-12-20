import { fireEvent, within, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "../../app/theme/ThemeProvider";
import { BackupProvider } from "./BackupContext";
import { RESTORE_RECEIPT, type BackupService } from "./BackupService";
import { SettingsPage } from "./SettingsPage";
import { Guide } from "../guide/Guide";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { getLegacyBackupName } from "../../shared/db/database";
import { deleteAiServiceConfig, getAiServiceConfig, listAiModels, saveAiServiceConfig, type AiServiceInput } from "../../shared/aiService";

vi.mock("../../shared/db/database", () => ({ getLegacyBackupName: vi.fn(() => null) }));

vi.mock("../../shared/aiService", () => ({
  getAiServiceConfig: vi.fn().mockResolvedValue({
    configured: false,
    provider: "deepseek",
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
  }),
  saveAiServiceConfig: vi.fn(async ({ profileId, provider, model, displayName, baseUrl, translationModel }: AiServiceInput) => {
    const config = { configured: true, provider, model, displayName, baseUrl, translationModel };
    return { ...config, profileId, profiles: { [profileId]: config } };
  }),
  listAiModels: vi.fn().mockResolvedValue([]),
  deleteAiServiceConfig: vi.fn().mockResolvedValue(undefined),
}));

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

function ProgrammaticThemeControls() {
  const { setPreference } = useTheme();
  return (
    <>
      <button onClick={() => void setPreference("dark")}>选择深色</button>
      <button onClick={() => void setPreference("light")}>选择浅色</button>
    </>
  );
}

function createBackupService(overrides: Partial<BackupService> = {}): BackupService {
  return {
    getAppInfo: vi.fn().mockResolvedValue({ version: "0.1.0", dataLocation: "/local/fangcun" }),
    createBackup: vi.fn().mockResolvedValue("/backup/fangcun.zip"),
    selectBackup: vi.fn().mockResolvedValue({
      name: "工作资料.zip", manifest: { appVersion: "0.1.9", createdAt: "2026-08-22T10:00:00.000Z" }, database: new Uint8Array(),
    }),
    restoreBackup: vi.fn().mockResolvedValue("/local/fangcun/fangcun-before-restore.zip"),
    ...overrides,
  } as unknown as BackupService;
}

function renderSettings(
  onPreferenceChange: (preference: "system" | "light" | "dark") => Promise<void>,
  backupService = createBackupService(),
  onBrowserChange = vi.fn().mockResolvedValue(undefined),
  path = "/settings",
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider initialPreference="system" onPreferenceChange={onPreferenceChange}>
        <BrowserPreferenceProvider initialPreference="system" onPreferenceChange={onBrowserChange}>
          <BackupProvider service={backupService}><Guide><SettingsPage /></Guide></BackupProvider>
        </BrowserPreferenceProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

function renderAiSettings() {
  renderSettings(vi.fn().mockResolvedValue(undefined), undefined, undefined, "/settings#ai");
}

describe("SettingsPage", () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  });

  it("guides provider setup without saving or activating a service", async () => {
    vi.stubGlobal("localStorage", window.sessionStorage);
    try {
      const user = userEvent.setup();
      renderAiSettings();
      expect(await screen.findByText("选择你的服务商")).toBeVisible();
      expect(screen.getByRole("dialog")).toHaveAttribute("data-side");
      expect(screen.getByRole("switch", { name: "下次仍显示" })).not.toBeChecked();
      await user.click(screen.getByText("下一步"));
      expect(screen.getByText("连接模型")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "试一试" }));
      expect(screen.getByLabelText("API Key")).toHaveFocus();
      expect(saveAiServiceConfig).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("protects a service draft from navigation when replaying the guide", async () => {
    const user = userEvent.setup();
    renderAiSettings();
    const model = await screen.findByLabelText("模型");
    await user.clear(model);
    await user.type(model, "draft-model");
    await user.click(screen.getByRole("link", { name: "通用" }));
    expect(screen.getByRole("button", { name: "重看引导" })).toBeDisabled();
    await user.click(screen.getByRole("link", { name: "数据与恢复" }));
    await user.click(screen.getByRole("button", { name: "从备份恢复" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("请先回到「智能服务」");
    expect(screen.getByRole("link", { name: "智能服务" })).toHaveAccessibleDescription("未保存");
    await user.click(screen.getByRole("link", { name: "智能服务" }));
    expect(screen.getByLabelText("模型")).toHaveValue("draft-model");
  });

  it("改回原模型后不再拦截离开，另有未保存的密钥时仍保护", async () => {
    const user = userEvent.setup();
    renderAiSettings();
    const model = await screen.findByLabelText("模型") as HTMLInputElement;
    const original = model.value;
    const settings = model.closest(".settings-page")!;
    fireEvent.change(model, { target: { value: original + "-temp" } });
    expect(settings).toHaveAttribute("data-unsaved", "true");
    fireEvent.change(model, { target: { value: original } });
    expect(settings).not.toHaveAttribute("data-unsaved");
    await user.type(screen.getByLabelText("API Key"), "demo");
    expect(settings).toHaveAttribute("data-unsaved", "true");
    await user.clear(screen.getByLabelText("API Key"));
    expect(settings).not.toHaveAttribute("data-unsaved");
    await user.click(screen.getByRole("link", { name: "通用" }));
    const guide = screen.getByRole("switch", { name: "新手引导" });
    const replay = screen.getByRole("button", { name: "重看引导" });
    if (guide.getAttribute("aria-checked") === "true") expect(replay).toBeEnabled();
    else expect(replay).toHaveAttribute("title", "请先打开新手引导");
    await user.click(screen.getByRole("link", { name: "数据与恢复" }));
    await user.click(screen.getByRole("button", { name: "从备份恢复" }));
    expect(await screen.findByText("工作资料.zip")).toBeVisible();
  });

  it("links directly to settings sections and the translation and import tools", async () => {
    const user = userEvent.setup();
    renderSettings(vi.fn(), undefined, undefined, "/settings#language");
    expect(screen.getByRole("link", { name: "语言与权限" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "前往翻译" })).toHaveAttribute("href", "/tools/translation#selection");
    expect(screen.getByText(/临时复制选区/)).not.toBeVisible();
    expect(screen.getByText(/发给有道/)).not.toBeVisible();
    await user.click(screen.getByText("辅助功能与剪贴板"));
    expect(screen.getByText(/临时复制选区/)).toBeVisible();
    await user.click(screen.getByText("划词会发送哪些内容？"));
    expect(screen.getByText(/发给有道/)).toBeVisible();
    expect(screen.getByRole("link", { name: "智能服务" })).toHaveAttribute("href", "/settings#ai");
    expect(screen.getByRole("link", { name: "数据与恢复" })).toHaveAttribute("href", "/settings#data");
    await user.click(screen.getByRole("link", { name: "通用" }));
    expect(screen.getByRole("link", { name: "导入书签" })).toHaveAttribute("href", "/bookmarks?import=1");
  });

  it("allows retry after app info fails without presenting a fallback version or path", async () => {
    const user = userEvent.setup();
    const getAppInfo = vi.fn().mockRejectedValueOnce(new Error("not ready"))
      .mockResolvedValueOnce({ version: "0.2.0-beta.3", dataLocation: "/local/fangcun" });
    renderSettings(vi.fn(), createBackupService({ getAppInfo }), undefined, "/settings#about");
    expect(await screen.findByText("无法读取版本信息")).toBeInTheDocument();
    expect(screen.queryByText(/0\.1\.0/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "反馈问题" })).toHaveAccessibleDescription(/GitHub.*公开/);
    expect(screen.getByText(/举报不当 AI 内容/)).toBeVisible();
    expect(screen.getByRole("link", { name: "反馈问题" })).toHaveAttribute("href", "https://github.com/BIT-Penry/fangcun/issues/new/choose");
    expect(screen.getByRole("link", { name: "版本说明与下载" })).toHaveAttribute("href", "https://github.com/BIT-Penry/fangcun/releases");
    await user.click(screen.getByRole("link", { name: "数据与恢复" }));
    expect(screen.getByText("无法读取数据目录")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新读取" }));
    expect(await screen.findByText("/local/fangcun")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "关于" }));
    expect(screen.getByText("版本 0.2.0-beta.3")).toBeInTheDocument();
  });

  it("describes the backup scope and locates the legacy snapshot after migration", async () => {
    const name = "fangcun-before-migration-12-1.db";
    vi.mocked(getLegacyBackupName).mockReturnValue(name);
    try {
      renderSettings(vi.fn(), undefined, undefined, "/settings#data");
      expect(await screen.findByText("/local/fangcun")).toBeInTheDocument();
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(screen.getByText(/查看旧日记和待办/)).toBeInTheDocument();
      expect(screen.getByText("备份包含")).not.toBeVisible();
      await userEvent.click(screen.getByText("备份包含哪些内容？"));
      expect(screen.getByText("备份包含")).toBeVisible();
      expect(screen.getByText("备份包含").nextElementSibling).toHaveTextContent("单词本");
      expect(screen.getByText("不包含").nextElementSibling).toHaveTextContent("API Key");
    } finally {
      vi.mocked(getLegacyBackupName).mockReturnValue(null);
    }
  });

  it("blocks incomplete configuration while Keychain is unavailable and allows retry", async () => {
    const user = userEvent.setup();
    vi.mocked(getAiServiceConfig).mockRejectedValueOnce(new Error("unavailable"));
    renderAiSettings();
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取 macOS 钥匙串");
    expect(screen.queryByRole("button", { name: "验证并启用" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新读取" }));
    expect(await screen.findByLabelText("模型")).toHaveValue("deepseek-v4-flash");
    await user.type(screen.getByLabelText("文本翻译加速模型"), "my-model");
    await user.click(screen.getByRole("link", { name: "通用" }));
    await user.click(screen.getByRole("link", { name: "智能服务" }));
    expect(screen.getByLabelText("文本翻译加速模型")).toHaveValue("my-model");
  });

  it.each([
    ["Qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
    ["MiniMax", "https://api.minimaxi.com/v1"],
    ["GLM", "https://open.bigmodel.cn/api/paas/v4"],
    ["Xiaomi MiMo", "https://api.xiaomimimo.com/v1"],
    ["火山引擎", "https://ark.cn-beijing.volces.com/api/v3"],
  ])("connects the %s preset through the existing compatible API", async (name, baseUrl) => {
    const user = userEvent.setup();
    renderAiSettings();
    await screen.findByText("尚未配置 AI 服务");
    const provider = screen.getByRole("group", { name: "服务商" });
    expect(within(provider).getAllByRole("radio")).toHaveLength(8);
    await user.click(within(provider).getByRole("radio", { name }));
    expect(screen.getByLabelText("Base URL")).toHaveValue(baseUrl);
    expect(screen.getByLabelText("服务名称")).toHaveValue(name);
    await user.type(screen.getByLabelText("模型"), "account-model");
    await user.type(screen.getByLabelText("API Key"), "test-preset-key");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));
    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      activate: true, profileId: expect.any(String),
      provider: "custom", displayName: name, baseUrl, model: "account-model", apiKey: "test-preset-key",
    }));
  });

  it("keeps the preset chooser separate from the active configuration and clears keys when switching", async () => {
    const user = userEvent.setup();
    renderAiSettings();
    await screen.findByText("尚未配置 AI 服务");
    expect(screen.getByRole("radio", { name: "DeepSeek" })).toBeChecked();
    await user.type(screen.getByLabelText("API Key"), "test-only");
    await user.click(screen.getByText("DeepSeek"));
    expect(screen.getByLabelText("API Key")).toHaveValue("test-only");
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      await user.click(screen.getByText("Kimi"));
      expect(screen.getByLabelText("API Key")).toHaveValue("test-only");
      await user.click(screen.getByText("Kimi"));
      expect(ask).toHaveBeenCalledTimes(2);
    } finally { ask.mockRestore(); }
    expect(screen.getByRole("radio", { name: "Kimi" })).toBeChecked();
    expect(screen.getByLabelText("API Key")).toHaveValue("");
    expect(saveAiServiceConfig).not.toHaveBeenCalled();
  });

  it("切换前可以保留未保存的自定义服务，确认放弃后不沿用密钥或网址", async () => {
    const user = userEvent.setup();
    renderAiSettings();
    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: "自定义" }));
    await user.type(screen.getByLabelText("服务名称"), "临时配置");
    await user.type(screen.getByLabelText("Base URL"), "http://localhost:1234/v1");
    await user.type(screen.getByLabelText("模型"), "local-model");
    await user.type(screen.getByLabelText("API Key"), "test-only");
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      const switchTo = screen.getByRole("radio", { name: "DeepSeek" });
      await user.click(switchTo);
      expect(screen.getByRole("radio", { name: "自定义" })).toBeChecked();
      expect(screen.getByLabelText("服务名称")).toHaveValue("临时配置");
      expect(screen.getByLabelText("模型")).toHaveValue("local-model");
      expect(screen.getByLabelText("API Key")).toHaveValue("test-only");
      expect(screen.getByLabelText("Base URL").closest('[data-unsaved="true"]')).not.toBeNull();
      await user.click(switchTo);
      expect(switchTo).toBeChecked();
      expect(screen.getByLabelText("API Key")).toHaveValue("");
      await user.click(screen.getByRole("radio", { name: "自定义" }));
      expect(screen.getByLabelText("Base URL")).toHaveValue("");
      expect(ask).toHaveBeenCalledTimes(2);
    } finally { ask.mockRestore(); }
  });

  it("preserves an existing custom gateway when switching back from a preset", async () => {
    const gateway = { configured: true, provider: "custom" as const, displayName: "ZGCA", baseUrl: "https://gateway.example/v1", model: "saved-model" };
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({ ...gateway, profileId: "legacy", profiles: { legacy: gateway } });
    const user = userEvent.setup();
    renderAiSettings();
    await screen.findByText("已启用 ZGCA");
    await user.click(screen.getByRole("radio", { name: "Qwen" }));
    expect(screen.getByRole("button", { name: "获取模型" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "ZGCA" }));
    expect(screen.getByLabelText("服务名称")).toHaveValue("ZGCA");
    expect(screen.getByLabelText("Base URL")).toHaveValue("https://gateway.example/v1");
    expect(screen.getByLabelText("模型")).toHaveValue("saved-model");
    expect(screen.getByRole("button", { name: "获取模型" })).toBeEnabled();
  });

  it("previews initials and remembers a background per gateway without verifying again", async () => {
    vi.stubGlobal("localStorage", window.sessionStorage);
    try {
      const one = { configured: true, provider: "custom" as const, displayName: "zgca", baseUrl: "https://example.org/v1", model: "main" };
      const two = { ...one, displayName: "星河" };
      vi.mocked(getAiServiceConfig).mockResolvedValueOnce({ ...one, profileId: "one", profiles: { one, two } });
      const user = userEvent.setup();
      renderAiSettings();
      await screen.findByText("已启用 zgca");
      expect(screen.getAllByText("Z")).toHaveLength(2);
      await user.click(screen.getByRole("button", { name: "松青" }));
      await user.click(screen.getByRole("radio", { name: "星河" }));
      expect(screen.getAllByText("星")).toHaveLength(2);
      expect(screen.getByRole("button", { name: "朱砂" })).toHaveAttribute("aria-pressed", "true");
      await user.click(screen.getByRole("radio", { name: "zgca" }));
      expect(screen.getByRole("button", { name: "松青" })).toHaveAttribute("aria-pressed", "true");
      await user.click(screen.getByRole("radio", { name: "自定义" }));
      await user.type(screen.getByLabelText("服务名称"), "  方寸");
      expect(screen.getByText("方")).toBeVisible();
      expect(saveAiServiceConfig).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("saves a separate gateway, recalls its model and deletes only that card", async () => {
    const mini = { configured: true, provider: "custom" as const, displayName: "MiniMax", baseUrl: "https://api.minimaxi.com/v1", model: "mini" };
    const active = { ...mini, profileId: "legacy", profiles: { legacy: mini } };
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce(active);
    vi.mocked(saveAiServiceConfig).mockImplementationOnce(async ({ profileId, displayName, model, baseUrl }) =>
      ({ ...active, profiles: { legacy: mini, [profileId]: { ...mini, displayName, model, baseUrl } } }));
    const user = userEvent.setup();
    renderAiSettings();
    await user.click(await screen.findByRole("radio", { name: "自定义" }));
    await user.type(screen.getByLabelText("服务名称"), "ZGCA");
    await user.type(screen.getByLabelText("Base URL"), "https://gateway.example/v1");
    await user.type(screen.getByLabelText("模型"), "gateway-model");
    await user.type(screen.getByLabelText("API Key"), "test-key");
    expect(screen.getByRole("button", { name: "验证并保存" })).toHaveAccessibleDescription(/发送密钥.*不切换/);
    expect(screen.getByRole("button", { name: "获取模型" })).toHaveAccessibleDescription(/发送密钥/);
    await user.click(screen.getByRole("button", { name: "验证并保存" }));
    const { profileId, activate } = vi.mocked(saveAiServiceConfig).mock.calls[0][0];
    expect(activate).toBe(false);
    expect(profileId).not.toBe("legacy");
    await user.click(screen.getByRole("radio", { name: "MiniMax" }));
    await user.click(screen.getByRole("radio", { name: "ZGCA" }));
    expect(screen.getByLabelText("模型")).toHaveValue("gateway-model");
    expect(screen.getByLabelText("API Key")).toHaveValue("");
    expect(screen.getByRole("button", { name: "验证并启用" })).toBeEnabled();
    await user.type(screen.getByLabelText("Base URL"), "/changed");
    expect(screen.getByRole("button", { name: "验证并启用" })).toBeDisabled();
    vi.mocked(deleteAiServiceConfig).mockResolvedValueOnce(active);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "删除 AI 服务配置" }));
    confirm.mockRestore();
    expect(deleteAiServiceConfig).toHaveBeenCalledWith(profileId);
    expect(screen.queryByRole("radio", { name: "ZGCA" })).toBeNull();
    expect(screen.getByRole("radio", { name: "MiniMax" })).toBeChecked();
  });

  it("disables theme choices while persisting a selection", async () => {
    const user = userEvent.setup();
    const write = deferred<void>();
    const save = vi.fn().mockReturnValue(write.promise);
    renderSettings(save);
    await user.click(screen.getByRole("radio", { name: "深色" }));
    expect(save).toHaveBeenCalledWith("dark");
    expect(screen.getByText("保存中…")).toBeInTheDocument();
    for (const name of ["跟随系统", "浅色", "深色"]) expect(screen.getByRole("radio", { name })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "浅色" }));
    expect(save).toHaveBeenCalledOnce();
    write.resolve();
    await waitFor(() => expect(screen.getByText("已保存")).toBeInTheDocument());
  });

  it("ignores programmatic preference changes while a save is in flight", async () => {
    const user = userEvent.setup();
    const write = deferred<void>();
    const save = vi.fn().mockReturnValue(write.promise);
    render(
      <ThemeProvider initialPreference="system" onPreferenceChange={save}>
        <ProgrammaticThemeControls />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "选择深色" }));
    await user.click(screen.getByRole("button", { name: "选择浅色" }));
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith("dark");
    write.resolve();
  });

  it("restores the previous selection after a failed save", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockRejectedValue(new Error("write failed"));
    renderSettings(save);
    await user.click(screen.getByRole("radio", { name: "深色" }));
    await waitFor(() => expect(screen.getByText("保存失败")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("radio", { name: "跟随系统" })).toBeChecked());
  });

  it("creates a complete backup from the settings page", async () => {
    const user = userEvent.setup();
    const backupService = createBackupService();
    renderSettings(vi.fn().mockResolvedValue(undefined), backupService, undefined, "/settings#data");
    await user.click(screen.getByRole("button", { name: "创建数据库备份" }));
    await waitFor(() => expect(backupService.createBackup).toHaveBeenCalledOnce());
    expect(screen.getByText(/备份已保存至/)).toHaveTextContent("/backup/fangcun.zip");
  });

  it("shows a failed backup read-back distinctly from a successful save", async () => {
    const user = userEvent.setup();
    const service = createBackupService({ createBackup: vi.fn().mockRejectedValue(new Error("备份未通过读回校验，请换一个目录重新备份。")) });
    renderSettings(vi.fn(), service, undefined, "/settings#data");
    await user.click(screen.getByRole("button", { name: "创建数据库备份" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("未通过读回校验");
    expect(screen.queryByText(/备份已保存至/)).toBeNull();
  });

  it("shows the selected backup, local creation date and replacement scope before allowing restore", async () => {
    const user = userEvent.setup();
    const service = createBackupService();
    renderSettings(vi.fn(), service, undefined, "/settings#data");
    await user.click(screen.getByRole("button", { name: "从备份恢复" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("工作资料.zip")).toBeVisible();
    expect(dialog.getByText("0.1.9")).toBeVisible();
    expect(dialog.getByText(new Date("2026-08-22T10:00:00.000Z").toLocaleString("zh-CN"))).toBeVisible();
    expect(dialog.getByText("将替换").nextElementSibling).toHaveTextContent("书签");
    expect(dialog.getByText("保持不变").nextElementSibling).toHaveTextContent("API Key");
    await user.click(dialog.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(service.restoreBackup).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "从备份恢复" }));
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    expect(service.restoreBackup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "工作资料.zip" }));
    expect(await screen.findByText(/恢复成功/)).toHaveTextContent("/local/fangcun/fangcun-before-restore.zip");
  });

  it("shows the safety copy once after reopening the restored database", async () => {
    sessionStorage.setItem(RESTORE_RECEIPT, "/local/fangcun/fangcun-before-restore-01.zip");
    renderSettings(vi.fn(), undefined, undefined, "/settings#data");
    expect(await screen.findByText(/恢复成功/)).toHaveTextContent("/local/fangcun/fangcun-before-restore-01.zip");
    expect(sessionStorage.getItem(RESTORE_RECEIPT)).toBeNull();
  });

  it("does not show confirmation when archive checks fail", async () => {
    const user = userEvent.setup();
    const service = createBackupService({ selectBackup: vi.fn().mockRejectedValue(new Error("备份文件缺少数据库或版本清单")) });
    renderSettings(vi.fn(), service, undefined, "/settings#data");
    await user.click(screen.getByRole("button", { name: "从备份恢复" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("备份文件缺少数据库或版本清单");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(service.restoreBackup).not.toHaveBeenCalled();
  });

  it("keeps backup controls disabled when copying the path fails during a backup", async () => {
    const user = userEvent.setup();
    const pending = deferred<string>();
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("unavailable"));
    try {
      renderSettings(vi.fn(), createBackupService({ createBackup: () => pending.promise }), undefined, "/settings#data");
      await screen.findByText("/local/fangcun");
      await user.click(screen.getByRole("button", { name: "创建数据库备份" }));
      await user.click(screen.getByRole("button", { name: "复制数据目录路径" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("复制失败");
      expect(screen.getByRole("button", { name: "从备份恢复" })).toBeDisabled();
      pending.resolve("/backup/fangcun.zip");
      expect(await screen.findByText(/备份已保存至/)).toBeInTheDocument();
    } finally {
      clipboard.mockRestore();
    }
  });

  it("offers Windows browsers and explains encrypted AI storage", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    try {
      const user = userEvent.setup();
      renderSettings(vi.fn());
      expect(screen.queryByRole("option", { name: "Safari" })).toBeNull();
      expect(screen.getByRole("option", { name: "Edge" })).toBeInTheDocument();
      await user.click(screen.getByRole("link", { name: "智能服务" }));
      await screen.findByText("尚未配置 AI 服务");
      expect(screen.getByText(/Windows DPAPI/)).toHaveTextContent("不包含在备份中");
      await user.click(screen.getByRole("link", { name: "关于" }));
      expect(screen.getByText("Windows · 手动更新")).toBeVisible();
      expect(screen.queryByRole("button", { name: "检查更新" })).toBeNull();
    } finally {
      platform.mockRestore();
    }
  });

  it("persists the preferred browser", async () => {
    const user = userEvent.setup();
    const saveBrowser = vi.fn().mockResolvedValue(undefined);
    renderSettings(vi.fn().mockResolvedValue(undefined), createBackupService(), saveBrowser);
    await user.selectOptions(screen.getByRole("combobox", { name: "默认浏览器" }), "chrome");
    expect(saveBrowser).toHaveBeenCalledWith("chrome");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "默认浏览器" })).toHaveValue("chrome"));
  });

  it("switches provider and saves its model and API key", async () => {
    const user = userEvent.setup();
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({
      configured: false,
      provider: "deepseek",
      displayName: "DeepSeek",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
    });
    renderAiSettings();

    expect(await screen.findByText("尚未配置 AI 服务")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Kimi" }));
    expect(screen.getByLabelText("模型")).toHaveValue("kimi-k3");
    expect(screen.getByRole("radio", { name: "快速模型" })).toBeChecked();
    expect(screen.getByText("kimi-k2.6")).toBeVisible();
    expect(screen.getByText("截图翻译、公式识别使用 kimi-k3")).toBeVisible();
    await user.type(screen.getByLabelText("API Key"), "sk-kimi-test-123");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));

    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      activate: true, profileId: expect.any(String),
      provider: "kimi",
      displayName: "Kimi",
      baseUrl: "https://api.moonshot.cn/v1",
      model: "kimi-k3",
      apiKey: "sk-kimi-test-123",
    }));
    expect(screen.getByText("连接成功，已启用 Kimi")).toBeInTheDocument();
  });

  it("lets Kimi explicitly follow the main model and switch back to the legacy fast default", async () => {
    const kimi = { configured: true, provider: "kimi" as const, displayName: "Kimi", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k3" };
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({ ...kimi, profileId: "kimi", profiles: { kimi } });
    const user = userEvent.setup();
    renderAiSettings();
    expect(await screen.findByRole("radio", { name: "快速模型" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "跟随主模型" }));
    expect(screen.getByText("kimi-k3")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "验证并启用" }));
    expect(saveAiServiceConfig).toHaveBeenLastCalledWith(expect.objectContaining({ model: "kimi-k3", translationModel: "kimi-k3", apiKey: "" }));
    await user.click(screen.getByRole("radio", { name: "DeepSeek" }));
    await user.click(screen.getByRole("radio", { name: "Kimi" }));
    expect(screen.getByRole("radio", { name: "跟随主模型" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "快速模型" }));
    await user.click(screen.getByRole("button", { name: "验证并启用" }));
    expect(saveAiServiceConfig).toHaveBeenLastCalledWith(expect.objectContaining({ translationModel: "" }));
  });

  it("preserves old Kimi non-default primary models and requires an ID for a custom translation model", async () => {
    const kimi = { configured: true, provider: "kimi" as const, displayName: "Kimi", baseUrl: "https://api.moonshot.cn/v1", model: "other-model" };
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({ ...kimi, profileId: "kimi", profiles: { kimi } });
    const user = userEvent.setup();
    renderAiSettings();
    expect(await screen.findByRole("radio", { name: "跟随主模型" })).toBeChecked();
    const modes = screen.getByRole("radiogroup", { name: "纯文本翻译" });
    await user.click(within(modes).getByRole("radio", { name: "自定义" }));
    const save = screen.getByRole("button", { name: "验证并启用" });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText("自定义纯文本翻译模型"), "custom-text");
    await user.click(save);
    expect(saveAiServiceConfig).toHaveBeenLastCalledWith(expect.objectContaining({ model: "other-model", translationModel: "custom-text" }));
    await user.click(screen.getByRole("radio", { name: "快速模型" }));
    await user.click(save);
    expect(saveAiServiceConfig).toHaveBeenLastCalledWith(expect.objectContaining({ model: "other-model", translationModel: "kimi-k2.6" }));
  });

  it("keeps a legacy HTTP profile editable while blocking validation and model discovery", async () => {
    const user = userEvent.setup();
    const saved = { configured: false, provider: "custom" as const, displayName: "旧服务", baseUrl: "http://host.example/v1", model: "sample" };
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({ ...saved, profileId: "old", profiles: { old: saved } });
    const previousLoads = vi.mocked(listAiModels).mock.calls.length;
    const previousSaves = vi.mocked(saveAiServiceConfig).mock.calls.length;
    renderAiSettings();
    expect(await screen.findByText("已暂停请求，原有配置已保留")).toBeVisible();
    const url = screen.getByLabelText("Base URL");
    expect(url).toHaveValue(saved.baseUrl);
    expect(url).toHaveAccessibleDescription(/远程服务须改用 HTTPS/);
    expect(screen.getByRole("button", { name: "删除 AI 服务配置" })).toBeEnabled();
    const models = screen.getByRole("button", { name: "获取模型" });
    const save = screen.getByRole("button", { name: "验证并启用" });
    expect(models).toBeDisabled();
    expect(save).toBeDisabled();
    expect(listAiModels).toHaveBeenCalledTimes(previousLoads);
    expect(saveAiServiceConfig).toHaveBeenCalledTimes(previousSaves);
    await user.clear(url);
    await user.type(url, "https://host.example/v1");
    expect(models).toBeDisabled();
    await user.type(screen.getByLabelText("API Key"), "test-only");
    expect(models).toBeEnabled();
    expect(save).toBeEnabled();
  });

  it("supports a custom OpenAI-compatible service", async () => {
    const user = userEvent.setup();
    renderAiSettings();

    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: "自定义" }));
    await user.type(screen.getByLabelText("服务名称"), "本地网关");
    await user.type(screen.getByLabelText("Base URL"), "http://127.0.0.1:11434/v1");
    await user.type(screen.getByLabelText("模型"), "qwen-local");
    await user.type(screen.getByLabelText("API Key"), "local-test-key");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));

    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      activate: true, profileId: expect.any(String),
      provider: "custom",
      displayName: "本地网关",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen-local",
      apiKey: "local-test-key",
    }));
  });

  it("loads and selects models from a custom OpenAI-compatible service", async () => {
    const user = userEvent.setup();
    vi.mocked(listAiModels).mockResolvedValueOnce(["fast-model", "quality-model"]);
    renderAiSettings();

    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: "自定义" }));
    await user.type(screen.getByLabelText("服务名称"), "模型网关");
    await user.type(screen.getByLabelText("Base URL"), "https://gateway.example/v1");
    await user.type(screen.getByLabelText("API Key"), "test-key");
    await user.click(screen.getByRole("button", { name: "获取模型" }));

    await waitFor(() => expect(listAiModels).toHaveBeenCalledWith({
      provider: "custom",
      displayName: "模型网关",
      baseUrl: "https://gateway.example/v1",
      apiKey: "test-key",
    }));
    expect(screen.getByLabelText("模型")).toHaveValue("fast-model");
    expect(screen.getByRole("option", { name: "fast-model" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "quality-model" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("模型"), "quality-model");
    expect(screen.getByLabelText("模型")).toHaveValue("quality-model");
    expect(screen.getByText("已读取 2 个可用模型")).toBeInTheDocument();
  });

  it("saves an optional fast translation model on the same custom gateway", async () => {
    const user = userEvent.setup();
    renderAiSettings();
    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: "自定义" }));
    await user.type(screen.getByLabelText("服务名称"), "ZCGA");
    await user.type(screen.getByLabelText("Base URL"), "https://zcga.example/v1");
    await user.type(screen.getByLabelText("模型"), "kimi-k2.5");
    await user.type(screen.getByLabelText("文本翻译加速模型"), "gpt-4o-mini");
    await user.type(screen.getByLabelText("API Key"), "zcga-key-123");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));

    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      activate: true, profileId: expect.any(String),
      provider: "custom",
      displayName: "ZCGA",
      baseUrl: "https://zcga.example/v1",
      model: "kimi-k2.5",
      translationModel: "gpt-4o-mini",
      apiKey: "zcga-key-123",
    }));
  });
});
