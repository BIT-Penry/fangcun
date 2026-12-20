import { act, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { emitTo } from "@tauri-apps/api/event";
import { DraftHistoryGuard, useDraftGuard } from "./useDraftGuard";

vi.mock("@tauri-apps/api/event", () => ({ emitTo: vi.fn().mockResolvedValue(undefined) }));
const warn = vi.fn();

function Editor() {
  useDraftGuard(warn);
  return <Routes>
    <Route path="/" element={<Link to="/edit">打开</Link>} />
    <Route path="/edit" element={<textarea data-unsaved="true" aria-label="草稿" />} />
  </Routes>;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("历史后退取消时保留原输入，确认后才能离开，只向桌面发送是否编辑", async () => {
  const ask = vi.fn().mockResolvedValueOnce("取消").mockResolvedValueOnce("确认");
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: ask });
  window.history.replaceState(null, "", "/");
  const user = userEvent.setup();
  render(<BrowserRouter><DraftHistoryGuard /><Editor /></BrowserRouter>);
  await user.click(screen.getByText("打开"));
  await user.type(screen.getByLabelText("草稿"), "保留这段");
  await waitFor(() => expect(emitTo).toHaveBeenLastCalledWith({ kind: "App" }, "fangcun:draft-active", true));
  act(() => window.history.back());
  await waitFor(() => {
    expect(ask).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/edit");
  });
  expect(screen.getByLabelText("草稿")).toHaveValue("保留这段");
  act(() => window.history.back());
  expect(await screen.findByText("打开")).toBeVisible();
  await waitFor(() => expect(emitTo).toHaveBeenLastCalledWith({ kind: "App" }, "fangcun:draft-active", false));
});
