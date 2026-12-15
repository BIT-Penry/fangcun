import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

describe("App", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders the database bootstrap state", () => {
    render(<App />);
    expect(screen.getByText("正在打开方寸…")).toBeInTheDocument();
    expect(screen.queryByText("方寸之间，自有天地")).toBeNull();
  });

  it("keeps the macOS title draggable while the workspace loads", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn(() => new Promise(() => {})) });
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    render(<App />);
    expect(screen.getByText("方寸之间，自有天地")).toHaveAttribute("data-tauri-drag-region");
    expect(screen.getByText("正在打开方寸…")).toBeVisible();
  });
});
