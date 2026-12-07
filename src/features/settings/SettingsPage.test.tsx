import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "../../app/theme/ThemeProvider";
import { BackupProvider } from "./BackupContext";
import type { BackupService } from "./BackupService";
import { SettingsPage } from "./SettingsPage";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { getAiServiceConfig, listAiModels, saveAiServiceConfig } from "../../shared/aiService";

vi.mock("../../shared/aiService", () => ({
  getAiServiceConfig: vi.fn().mockResolvedValue({
    configured: false,
    provider: "deepseek",
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
  }),
  saveAiServiceConfig: vi.fn().mockResolvedValue(undefined),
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
    restoreBackup: vi.fn().mockResolvedValue("fangcun-before-restore.zip"),
    ...overrides,
  } as unknown as BackupService;
}

function renderSettings(
  onPreferenceChange: (preference: "system" | "light" | "dark") => Promise<void>,
  backupService = createBackupService(),
  onBrowserChange = vi.fn().mockResolvedValue(undefined),
) {
  return render(
    <MemoryRouter>
      <ThemeProvider initialPreference="system" onPreferenceChange={onPreferenceChange}>
        <BrowserPreferenceProvider initialPreference="system" onPreferenceChange={onBrowserChange}>
          <BackupProvider service={backupService}><SettingsPage /></BackupProvider>
        </BrowserPreferenceProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe("SettingsPage", () => {
  it.each([
    ["Qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
    ["MiniMax", "https://api.minimaxi.com/v1"],
    ["GLM", "https://open.bigmodel.cn/api/paas/v4"],
    ["Xiaomi MiMo", "https://api.xiaomimimo.com/v1"],
    ["火山引擎", "https://ark.cn-beijing.volces.com/api/v3"],
  ])("connects the %s preset through the existing compatible API", async (name, baseUrl) => {
    const user = userEvent.setup();
    renderSettings(vi.fn().mockResolvedValue(undefined));
    await screen.findByText("尚未配置 AI 服务");
    expect(screen.getByRole("radiogroup", { name: "AI 服务" }).querySelectorAll('[role="radio"]')).toHaveLength(8);
    await user.click(screen.getByRole("radio", { name: new RegExp(name) }));
    expect(screen.getByLabelText("Base URL")).toHaveValue(baseUrl);
    expect(screen.getByLabelText("服务名称")).toHaveValue(name);
    await user.type(screen.getByLabelText("模型"), "account-model");
    await user.type(screen.getByLabelText("API Key"), "test-preset-key");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));
    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      provider: "custom", displayName: name, baseUrl, model: "account-model", apiKey: "test-preset-key",
    }));
  });

  it("preserves an existing custom gateway when switching back from a preset", async () => {
    vi.mocked(getAiServiceConfig).mockResolvedValueOnce({ configured: true, provider: "custom", displayName: "ZGCA", baseUrl: "https://gateway.example/v1", model: "saved-model" });
    const user = userEvent.setup();
    renderSettings(vi.fn().mockResolvedValue(undefined));
    await screen.findByText("已启用 ZGCA");
    await user.click(screen.getByRole("radio", { name: /Qwen/ }));
    expect(screen.getByRole("button", { name: "获取模型" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: /自定义/ }));
    expect(screen.getByLabelText("服务名称")).toHaveValue("ZGCA");
    expect(screen.getByLabelText("Base URL")).toHaveValue("https://gateway.example/v1");
    expect(screen.getByLabelText("模型")).toHaveValue("saved-model");
    expect(screen.getByRole("button", { name: "获取模型" })).toBeEnabled();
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
    renderSettings(vi.fn().mockResolvedValue(undefined), backupService);
    await user.click(screen.getByRole("button", { name: "创建完整备份" }));
    await waitFor(() => expect(backupService.createBackup).toHaveBeenCalledOnce());
    expect(screen.getByText(/备份已保存至/)).toHaveTextContent("/backup/fangcun.zip");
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
    vi.mocked(saveAiServiceConfig).mockResolvedValueOnce(undefined);
    renderSettings(vi.fn().mockResolvedValue(undefined));

    expect(await screen.findByText("尚未配置 AI 服务")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Kimi/ }));
    expect(screen.getByLabelText("模型")).toHaveValue("kimi-k3");
    await user.type(screen.getByLabelText("API Key"), "sk-kimi-test-123");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));

    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      provider: "kimi",
      displayName: "Kimi",
      baseUrl: "https://api.moonshot.cn/v1",
      model: "kimi-k3",
      apiKey: "sk-kimi-test-123",
    }));
    expect(screen.getByText("连接成功，已启用 Kimi")).toBeInTheDocument();
  });

  it("supports a custom OpenAI-compatible service", async () => {
    const user = userEvent.setup();
    renderSettings(vi.fn().mockResolvedValue(undefined));

    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: /自定义/ }));
    await user.type(screen.getByLabelText("服务名称"), "本地网关");
    await user.type(screen.getByLabelText("Base URL"), "http://127.0.0.1:11434/v1");
    await user.type(screen.getByLabelText("模型"), "qwen-local");
    await user.type(screen.getByLabelText("API Key"), "local-test-key");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));

    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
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
    renderSettings(vi.fn().mockResolvedValue(undefined));

    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: /自定义/ }));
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
    renderSettings(vi.fn().mockResolvedValue(undefined));
    await screen.findByText("尚未配置 AI 服务");
    await user.click(screen.getByRole("radio", { name: /自定义/ }));
    await user.type(screen.getByLabelText("服务名称"), "ZCGA");
    await user.type(screen.getByLabelText("Base URL"), "https://zcga.example/v1");
    await user.type(screen.getByLabelText("模型"), "kimi-k2.5");
    await user.type(screen.getByLabelText("文本翻译加速模型"), "gpt-4o-mini");
    await user.type(screen.getByLabelText("API Key"), "zcga-key-123");
    await user.click(screen.getByRole("button", { name: "验证并启用" }));

    await waitFor(() => expect(saveAiServiceConfig).toHaveBeenCalledWith({
      provider: "custom",
      displayName: "ZCGA",
      baseUrl: "https://zcga.example/v1",
      model: "kimi-k2.5",
      translationModel: "gpt-4o-mini",
      apiKey: "zcga-key-123",
    }));
  });
});
