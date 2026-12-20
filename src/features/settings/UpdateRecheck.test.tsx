import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { UpdateSettings } from "./Updates";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const release = { version: "0.5.3", notes: "新版说明" };
const retained = { downloaded: 4702280, total: 11615753 };

afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function interrupted(phase: "paused" | "failed" = "paused") {
  vi.stubGlobal("localStorage", window.sessionStorage);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  let report = () => {};
  vi.mocked(listen).mockImplementation(async (_, cb) => {
    report = () => cb({ id: 1, event: "fangcun-update-progress",
      payload: { ...release, ...retained, phase, attempt: 1, maxAttempts: 3, bytesPerSecond: 0, message: null } });
    return () => {};
  });
  vi.mocked(invoke).mockImplementation(async cmd => {
    if (cmd === "check_release") return release;
    if (cmd !== "download_release") throw new Error("不应安装");
    report();
    throw new Error(phase === "paused" ? "下载已暂停" : "连接中断");
  });
  const user = userEvent.setup();
  render(<UpdateSettings version="0.5.2" />);
  const check = () => user.click(screen.getByRole("button", { name: "检查更新" }));
  await check();
  await user.click(await screen.findByText("下载更新"));
  expect(await screen.findByText("继续下载")).toBeVisible();
  expect(screen.getByText("40%")).toBeVisible();
  return { user, check };
}

it("同包重新检查使用后端实际保留量，自动下载不覆盖用户暂停", async () => {
  const { user, check } = await interrupted();
  await user.click(screen.getByRole("switch", { name: "自动下载新版本" }));
  vi.mocked(invoke).mockResolvedValueOnce({ ...release, retained: { downloaded: 4800000, total: 12000000 } });
  await check();
  expect(screen.getByText("下载已暂停")).toBeVisible();
  expect(screen.getByText("继续下载")).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "4800000");
  expect(screen.getByRole("progressbar")).toHaveAttribute("max", "12000000");
  expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "download_release")).toHaveLength(1);
});

it("断网重查保留暂停信息，并显示检查失败的原因", async () => {
  const { check } = await interrupted();
  vi.mocked(invoke).mockRejectedValueOnce("无法连接 GitHub，请稍后重试");
  await check();
  expect(screen.getByRole("alert")).toHaveTextContent("无法连接 GitHub");
  expect(screen.getByText("继续下载")).toBeVisible();
  expect(screen.getByText("40%")).toBeVisible();
});

it("失败后同包可继续，版本号相同但签名替换时清除旧进度", async () => {
  const { check } = await interrupted("failed");
  vi.mocked(invoke).mockResolvedValueOnce({ ...release, retained: { ...retained, total: null } });
  await check();
  expect(screen.getByText("已保留进度")).toBeVisible();
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("value");
  expect(screen.getByText("继续下载")).toBeVisible();
  vi.mocked(invoke).mockResolvedValueOnce({ ...release, notes: "签名已替换的包" });
  await check();
  expect(screen.getByText("下载更新")).toBeVisible();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("检查确认已无新版后，不保留旧包入口或进度", async () => {
  const { check } = await interrupted();
  vi.mocked(invoke).mockResolvedValueOnce(null);
  await check();
  expect(screen.getByText("已是最新版本")).toBeVisible();
  expect(screen.queryByText("继续下载")).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
});
