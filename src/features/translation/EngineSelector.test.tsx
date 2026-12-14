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
