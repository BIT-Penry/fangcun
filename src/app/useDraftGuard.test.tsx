import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { emitTo } from "@tauri-apps/api/event";
import { allowDraftNavigation, closeConfirmedPopup, DraftHistoryGuard, useDraftGuard } from "./useDraftGuard";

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

it("翻译浮窗独立同步，不会把主窗口的草稿标为已保存，关闭失败恢复保护", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.mocked(emitTo).mockClear();
  function Popup() {
    useDraftGuard(warn, "translation");
    return <textarea data-unsaved="true" defaultValue="只保留在编辑器" />;
  }
  render(<Popup />);
  const app = { kind: "App" };
  const name = "fangcun:translation-draft-active";
  await waitFor(() => expect(emitTo).toHaveBeenCalledWith(app, name, true));
  const close = vi.fn(async () => {
    expect(emitTo).toHaveBeenLastCalledWith(app, name, false);
    throw new Error("关闭失败");
  });
  await expect(closeConfirmedPopup(close)).rejects.toThrow("关闭失败");
  expect(close).toHaveBeenCalledOnce();
  expect(vi.mocked(emitTo).mock.calls).toEqual([[app, name, true], [app, name, false], [app, name, true]]);
  expect(screen.getByRole("textbox")).toHaveValue("只保留在编辑器");
});

it("保存时拦截离开，确认期间的新输入也不能被旧确认结果丢弃", async () => {
  let finish!: (value: string) => void;
  const ask = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: ask });
  function Draft({ pending }: { pending: boolean }) {
    useDraftGuard(warn);
    return <input aria-label="草稿" data-save-pending={pending} data-unsaved="true" />;
  }
  const view = render(<Draft pending />);
  await waitFor(() => expect(emitTo).toHaveBeenLastCalledWith({ kind: "App" }, "fangcun:draft-active", "saving"));
  expect(await allowDraftNavigation()).toBe(false);
  expect(ask).not.toHaveBeenCalled();
  view.rerender(<Draft pending={false} />);
  await waitFor(() => expect(emitTo).toHaveBeenLastCalledWith({ kind: "App" }, "fangcun:draft-active", true));
  const approval = allowDraftNavigation();
  fireEvent.input(screen.getByLabelText("草稿"), { target: { value: "刚改过的字" } });
  finish("确认");
  expect(await approval).toBe(false);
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
