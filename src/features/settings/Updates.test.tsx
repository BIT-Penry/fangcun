import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { UpdateSettings } from "./Updates";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
it("更新开关可通过键盘和整行标签切换，重新进入后保留设置", async () => {
  vi.stubGlobal("localStorage", window.sessionStorage);
  const user = userEvent.setup();
  const first = render(<UpdateSettings version="0.4.0" />);
  const check = screen.getByRole("switch", { name: "启动时检查更新" });
  expect(check).toBeChecked();
  expect(check).toHaveAccessibleDescription("每天一次");
  expect(screen.getByRole("switch", { name: "自动下载新版本" })).not.toBeChecked();
  check.focus();
  await user.keyboard(" ");
  await user.click(screen.getByText("自动下载新版本"));
  first.unmount();
  render(<UpdateSettings version="0.4.0" />);
  expect(screen.getByRole("switch", { name: "启动时检查更新" })).not.toBeChecked();
  expect(screen.getByRole("switch", { name: "自动下载新版本" })).toBeChecked();
  expect(invoke).not.toHaveBeenCalled();
  localStorage.removeItem("fangcun.update.check");
  localStorage.removeItem("fangcun.update.download");
  vi.unstubAllGlobals();
});

it("只在下载校验通过且确认重启后才请求安装", async () => {
  vi.stubGlobal("localStorage", window.sessionStorage);
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.mocked(invoke).mockResolvedValueOnce(null).mockResolvedValueOnce({ version: "1.0.1", notes: "新版说明" })
    .mockRejectedValueOnce("签名校验失败").mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
  render(<UpdateSettings />);
  await user.click(screen.getByText("检查更新"));
  expect(await screen.findByText("已是最新版本")).toBeVisible();
  await user.click(screen.getByText("自动下载新版本"));
  await user.click(screen.getByText("检查更新"));
  expect(await screen.findByText("签名校验失败")).toBeVisible();
  expect(screen.queryByText("安装并重启")).toBeNull();
  await user.click(screen.getByText("下载更新"));
  await user.click(await screen.findByText("安装并重启"));
  expect(invoke).toHaveBeenCalledTimes(4);
  await user.click(screen.getByText("安装并重启"));
  expect(invoke).toHaveBeenLastCalledWith("install_release", { version: "1.0.1" });
  confirm.mockRestore();
  localStorage.removeItem("fangcun.update.download");
  localStorage.removeItem("fangcun.update.last");
  vi.unstubAllGlobals();
});
