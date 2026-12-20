import { act, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { HomeResetSummary, ResetAlerts, type ResetEvent } from "./ResetAlerts";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
    listeners.set(name, callback);
    return () => listeners.delete(name);
  },
}));

const scheduled: ResetEvent = {
  id: "new", tool: "codex", type: "usage_reset", stage: "scheduled",
  scope: "测试公告", occasion: "", announcedAt: "2026-12-11T04:00:00Z",
  completedAt: null, forecastAt: null, forecastBound: null, sourceUrl: null,
};
const status = {
  events: [scheduled], enabled: true, checkedAt: 1797732000, muted: [],
  busy: false, error: null, storageError: null,
};

function emit(event: string, payload: unknown) {
  act(() => listeners.get("reset-alerts-" + event)!({ payload }));
}

async function start() {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  render(<MemoryRouter><ResetAlerts><HomeResetSummary /></ResetAlerts></MemoryRouter>);
  await waitFor(() => expect(listeners.has("reset-alerts-status")).toBe(true));
  emit("status", status);
}

afterEach(() => { vi.unstubAllGlobals(); listeners.clear(); });

it("区分已开启、逐平台静音、全部静音与暂停，保留查看公告的入口", async () => {
  await start();
  const header = screen.getByRole("link", { name: /额度重置提醒/ });
  expect(header).toHaveTextContent("自动检查已开启");
  emit("status", { ...status, muted: ["codex"] });
  expect(header).toHaveTextContent("1 个平台已静音");
  expect(screen.getByRole("link", { name: /Codex.*已静音/ })).toHaveAttribute("href", "/tools/reset-alerts?tool=codex");
  expect(screen.getByRole("link", { name: /Gemini/ })).not.toHaveAccessibleName(/静音/);
  emit("status", { ...status, muted: ["codex", "antigravity", "claude-code"] });
  expect(header).toHaveTextContent("全部静音");
  expect(screen.getByRole("link", { name: /Claude Code/ })).toHaveAccessibleName(/已静音/);
  emit("status", { ...status, enabled: false, muted: ["codex"] });
  expect(header).toHaveTextContent("已暂停");
  expect(screen.getByRole("link", { name: /Codex/ })).not.toHaveAccessibleName(/静音/);
});

it("未定时间在首页和弹窗都不以首次公告时间代替", async () => {
  await start();
  const entry = screen.getByRole("link", { name: /Codex/ });
  expect(entry).toHaveTextContent(/重置预告.*时间待定/);
  expect(entry).not.toHaveTextContent(/12\/\d+/);
  expect(entry).toHaveAttribute("title", expect.stringContaining("时间待定"));
  emit("notice", [scheduled]);
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/时间待定/)).toHaveTextContent("测试公告");
  expect(dialog).not.toHaveTextContent(/12\/\d+/);
});

it("静音不覆盖缓存错误，发卡时间保留边界", async () => {
  await start();
  const event = { ...scheduled, type: "reset_card", forecastAt: "2099-12-11T04:00:00Z", forecastBound: "after" };
  emit("status", { ...status, events: [event], muted: ["codex", "antigravity", "claude-code"], error: "无法同步" });
  expect(screen.getByRole("link", { name: /额度重置提醒/ })).toHaveTextContent("仅缓存");
  expect(screen.getByRole("link", { name: /Codex/ })).toHaveTextContent(/发卡预告.*2099.*后/);
});
