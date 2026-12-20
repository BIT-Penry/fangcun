import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { UpdateNotice, UpdateSettings } from "./Updates";

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("保留正在编辑的草稿，跨页面继续下载，暂停后保留进度，校验失败禁止安装", async () => {
  vi.stubGlobal("localStorage", window.sessionStorage);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const release = { version: "1.0.2", notes: "新版说明" };
  let progress: (payload: Record<string, unknown>) => void = () => {};
  let fail: (message: string) => void = () => {};
  const off = vi.fn();
  vi.mocked(listen).mockImplementation(async (_, cb) => {
    progress = payload => cb({ id: 1, event: "fangcun-update-progress",
      payload: { ...release, attempt: 1, maxAttempts: 3, phase: "downloading", downloaded: 2500,
        total: 10000, bytesPerSecond: 1500, ...payload } });
    return off;
  });
  vi.mocked(invoke).mockImplementation(async cmd => {
    if (cmd === "check_release") return release;
    if (cmd === "cancel_release") {
      progress({ phase: "paused" });
      fail("下载已暂停");
      return;
    }
    if (cmd !== "download_release") throw new Error("不应安装");
    return new Promise((_, reject) => { fail = reject; progress({}); });
  });
  const user = userEvent.setup();
  const ui = (editing: boolean) => <MemoryRouter>
    <UpdateNotice />
    <Routes>
      <Route path="/" element={<textarea data-unsaved={editing} defaultValue="草稿" />} />
      <Route path="/settings" element={<UpdateSettings version="1.0.1" />} />
    </Routes>
  </MemoryRouter>;
  const view = render(ui(true));
  await user.click(await screen.findByRole("link", { name: /可更新/ }));
  expect(screen.getByDisplayValue("草稿")).toBeVisible();
  view.rerender(ui(false));
  await user.click(screen.getByRole("link", { name: /查看更新/ }));
  await user.click(await screen.findByText("下载更新"));
  expect(await screen.findByText("25%")).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "2500");
  expect(screen.getByText("1.5 KB/s")).toBeVisible();
  act(() => progress({ version: "0.1.0", downloaded: 7000 }));
  expect(screen.getByText("25%")).toBeVisible();
  act(() => progress({ phase: "retrying", message: "连接断开，请检查网络后重试" }));
  expect(screen.getByText(/即将重试/)).toBeVisible();
  expect(screen.getByText("连接断开")).toBeVisible();
  expect(screen.queryByText(/请检查网络后重试/)).toBeNull();
  await user.click(screen.getByText("暂停下载"));
  expect(await screen.findByText("下载已暂停")).toBeVisible();
  expect(off).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(screen.getByText("继续下载"));
  act(() => progress({ total: null }));
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("value");
  act(() => progress({ phase: "verifying" }));
  expect(screen.queryByText("暂停下载")).toBeNull();
  await act(async () => {
    progress({ phase: "failed", downloaded: 0 });
    fail("签名校验失败");
  });
  expect(screen.getByRole("alert")).toHaveTextContent("签名校验失败");
  expect(screen.queryByText("安装并重启")).toBeNull();
  expect(screen.getByText("下载更新")).toBeVisible();
  expect(off).toHaveBeenCalledTimes(2);

  // A replacement release must be discoverable after a stale or invalid download.
  const replacement = { version: "1.0.3", notes: "替换已失效的更新包" };
  vi.mocked(invoke).mockResolvedValueOnce(replacement).mockResolvedValueOnce(undefined);
  await user.click(screen.getByText("检查更新"));
  expect(await screen.findByText("新版本 1.0.3")).toBeVisible();
  await user.click(screen.getByText("下载更新"));
  const install = await screen.findByText("安装并重启");
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await user.click(install);
  expect(invoke).not.toHaveBeenCalledWith("install_release", expect.anything());
  // The installer succeeded, but a new draft appeared while it was running.
  vi.mocked(invoke).mockResolvedValueOnce("awaitingRestart");
  await user.click(install);
  expect(invoke).toHaveBeenCalledWith("install_release", { version: "1.0.3" });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(await screen.findByText(/安装完成.*保存.*重新打开/)).toBeVisible();
  expect(screen.queryByText("安装并重启")).toBeNull();
  expect(screen.queryByText("下载更新")).toBeNull();
  expect(screen.queryByText("检查更新")).toBeNull();
});
