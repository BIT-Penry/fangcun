import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { IpPage } from "./IpPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../shared/openExternal", () => ({ openExternalUrl: vi.fn(async () => {}) }));

const button = (name: string) => screen.getByRole("button", { name });
const report = { ip_info: { ip: "192.0.2.1" }, reputation: "greylist", request_id: "example" };

function setup() {
  const user = userEvent.setup();
  render(<MemoryRouter><BrowserPreferenceProvider><IpPage /></BrowserPreferenceProvider></MemoryRouter>);
  return user;
}

describe("IP 纯净度", () => {
  beforeEach(() => { vi.mocked(invoke).mockReset(); });

  it("checks only on request, masks the address and keeps verification links free of personal data", async () => {
    let finish!: (value: typeof report) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise<typeof report>(resolve => { finish = resolve; }));
    const user = setup();
    expect(invoke).not.toHaveBeenCalled();
    expect(button("检测本机 IP")).toHaveAccessibleDescription(/IPLogs 会收到公网 IP/);
    await user.click(button("检测本机 IP"));
    expect(button("查询中…")).toBeDisabled();
    expect(invoke).toHaveBeenCalledWith("check_ip_reputation");
    finish(report);
    expect(await screen.findByText("未见近期滥用")).toBeVisible();
    expect(screen.getByText("greylist")).toBeVisible();
    await user.click(screen.getByText("如何看结果"));
    expect(screen.getByText(/查询编号.*example/)).toBeVisible();
    expect(screen.queryByText(report.ip_info.ip)).toBeNull();
    await user.click(button("显示 IP"));
    expect(screen.getByText(report.ip_info.ip)).toBeVisible();
    await user.click(button("隐藏 IP"));
    expect(screen.queryByText(report.ip_info.ip)).toBeNull();
    await user.click(button("复制 IP"));
    expect(await navigator.clipboard.readText()).toBe(report.ip_info.ip);
    await user.click(button("IPLogs 数据说明"));
    expect(openExternalUrl).toHaveBeenCalledWith("https://iplogs.com/docs", "system");
    await user.click(button("隐私政策"));
    expect(openExternalUrl).toHaveBeenCalledWith("https://iplogs.com/privacy", "system");
    await user.click(button("用 IP.SB 对照"));
    expect(openExternalUrl).toHaveBeenCalledWith("https://ip.sb/", "system");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["allowlist", false, "未见近期滥用"],
    ["blocklist", false, "存在近期滥用记录"],
    ["allowlist", true, "暂无结论"],
    [null, false, "暂无结论"],
    ["unrecognized", false, "暂无结论"],
  ])("handles classification %s with pending=%s", async (reputation, probe_pending, heading) => {
    vi.mocked(invoke).mockResolvedValueOnce({ ip_info: { ip: "2001:db8::1" }, reputation, probe_pending });
    const user = setup();
    await user.click(button("检测本机 IP"));
    expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
    expect(screen.getByText("公网 IPv6")).toBeVisible();
  });

  it("keeps proxy score separate from abuse and compares only successful checks on this page", async () => {
    const proxy = { ...report, is_hosting: true, is_vpn: true, score: 0.85, verdict: "vpn_detected" };
    vi.mocked(invoke).mockResolvedValueOnce(proxy).mockResolvedValueOnce(proxy)
      .mockRejectedValueOnce("查询超时").mockResolvedValueOnce({ ...report, ip_info: { ip: "192.0.2.2" }, score: 0 });
    const user = setup();
    await user.click(button("检测本机 IP"));
    expect(await screen.findByText("85 / 100")).toBeVisible();
    expect(screen.getByText("未见近期滥用")).toBeVisible();
    expect(screen.getByText("数据中心 · VPN")).toBeVisible();
    expect(screen.queryByText(/出口未变|出口已变化/)).toBeNull();
    await user.click(button("重新检测"));
    expect(await screen.findByText("出口未变")).toBeVisible();
    await user.click(button("重新检测"));
    expect(await screen.findByText("查询超时")).toBeVisible();
    expect(screen.queryByText("85 / 100")).toBeNull();
    await user.click(button("重新检测"));
    expect(await screen.findByText("出口已变化")).toBeVisible();
    expect(screen.getByText("0 / 100")).toBeVisible();
    expect(screen.queryByText("192.0.2.2")).toBeNull();
  });

  it.each([[1.1, false], [-1, false], [null, false], [0, true]])(
    "never shows an unsupported score (%s, pending %s)", async (score, probe_pending) => {
      vi.mocked(invoke).mockResolvedValueOnce({ ...report, score, probe_pending });
      const user = setup();
      await user.click(button("检测本机 IP"));
      expect(await screen.findByText("代理特征")).toBeVisible();
      expect(screen.queryByRole("meter")).toBeNull();
    },
  );

  it("removes stale results and resets visibility when retrying a failed check", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(report).mockRejectedValueOnce("查询超时，请稍后重试").mockResolvedValueOnce(report);
    const user = setup();
    await user.click(button("检测本机 IP"));
    await user.click(button("显示 IP"));
    await user.click(button("重新检测"));
    expect(await screen.findByText("查询超时，请稍后重试")).toBeVisible();
    expect(screen.queryByText("greylist")).toBeNull();
    await user.click(button("重新检测"));
    expect(await screen.findByText("greylist")).toBeVisible();
    expect(screen.queryByText(report.ip_info.ip)).toBeNull();
  });
});
