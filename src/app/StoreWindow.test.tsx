import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";

vi.mock("../shared/distribution", () => ({ macAppStore: true }));
vi.mock("./AppBootstrap", () => ({ AppBootstrap: () => <div>主窗口</div> }));
vi.mock("../features/translation/TranslationPage", () => ({
  TranslationPage: ({ popup }: { popup?: boolean }) => <div>{popup && "手动翻译"}</div>,
}));
vi.mock("../features/translation/SelectionBar", () => ({ SelectionBar: () => <div>划词浮条</div> }));
afterEach(() => window.history.replaceState(null, "", "/"));

it("商店预检保留独立的手动翻译窗口", async () => {
  window.history.replaceState(null, "", "/?translation=1");
  render(<App />);
  expect(await screen.findByText("手动翻译")).toBeVisible();
  expect(screen.queryByText("主窗口")).toBeNull();
});

it("商店预检不打开跨应用划词浮条", () => {
  window.history.replaceState(null, "", "/?selectionBar=1");
  render(<App />);
  expect(screen.getByText("主窗口")).toBeVisible();
  expect(screen.queryByText("划词浮条")).toBeNull();
});
