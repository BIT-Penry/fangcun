import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { EngineSelector } from "./EngineSelector";

it.each([
  ["kimi-k3", undefined, "kimi-k2.6（快速翻译）"],
  ["kimi-k3", "kimi-k3", "kimi-k3"],
  ["kimi-k3", "custom-text", "custom-text（翻译加速）"],
  ["other-model", undefined, "other-model"],
  ["other-model", "kimi-k2.6", "kimi-k2.6（快速翻译）"],
])("shows the configured Kimi text model and keeps screenshots on %s for choice %s", (model, translationModel, expected) => {
  const config = { configured: true, provider: "kimi" as const, displayName: "Kimi", baseUrl: "https://api.moonshot.cn/v1", model, translationModel };
  const view = (screenshot: boolean) => <MemoryRouter>
    <EngineSelector config={config} engine="ai" onChange={vi.fn()} screenshot={screenshot} />
  </MemoryRouter>;
  const { rerender } = render(view(false));
  expect(screen.getByText(`Kimi · ${expected}`)).toBeVisible();
  rerender(view(true));
  expect(screen.getByText(`Kimi · ${model}`)).toBeVisible();
});

it("shows Apple offline labels and privacy copy for translation while keeping Youdao for dictionary", () => {
  const installed = { available: true, status: "installed" as const, engineLabel: "系统离线" as const };
  const supported = { available: true, status: "supported" as const, engineLabel: "系统离线" as const };

  const { rerender } = render(
    <MemoryRouter>
      <EngineSelector config={null} engine="fast" onChange={vi.fn()} appleStatus={installed} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("button", { name: "系统离线" })).toBeVisible();
  expect(screen.getByText("macOS 系统自带离线翻译，不上传原文")).toBeVisible();

  rerender(
    <MemoryRouter>
      <EngineSelector config={null} engine="fast" onChange={vi.fn()} appleStatus={supported} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("button", { name: "系统离线" })).toBeVisible();
  expect(screen.getByText("macOS 系统离线翻译（需先下载语言包）")).toBeVisible();

  rerender(
    <MemoryRouter>
      <EngineSelector config={null} engine="fast" onChange={vi.fn()} popup appleStatus={installed} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("option", { name: "系统离线" })).toBeInTheDocument();

  rerender(
    <MemoryRouter>
      <EngineSelector config={null} engine="fast" onChange={vi.fn()} dictionary appleStatus={installed} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("option", { name: "极速词典 · 有道" })).toBeInTheDocument();
  expect(screen.getByText("无需 API Key")).toBeVisible();
});
