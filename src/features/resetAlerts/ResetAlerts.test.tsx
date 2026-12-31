import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { openExternalUrl } from "../../shared/openExternal";
import { HomeResetSummary, ResetAlerts, type ResetEvent } from "./ResetAlerts";
import { ResetAlertsPage } from "./ResetAlertsPage";
import { DesktopNotice } from "./DesktopNotice";
import { ToolboxPage } from "../tools/ToolboxPage";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("../../shared/openExternal", () => ({ openExternalUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
    listeners.set(name, callback);
    return () => listeners.delete(name);
  },
}));

const scheduled: ResetEvent = {
  id: "1", tool: "codex", type: "usage_reset", stage: "scheduled", occasion: "", scope: "付费用户",
  announcedAt: "2026-12-18T05:00:00Z", completedAt: null, sourceUrl: "https://x.com/test/status/1",
  forecastAt: "2099-12-20T00:00:00Z", forecastBound: "before",
};
const done: ResetEvent = { ...scheduled, stage: "completed", completedAt: "2026-12-20T00:00:00Z", forecastAt: null };
const status = {
  events: [scheduled, { ...done, tool: "antigravity" }, { ...done, tool: "claude-code", type: "reset_card", sourceUrl: null },
    { ...done, id: "2", occasion: "上一次 Codex 重置" }],
  checkedAt: 1797732000, enabled: true, muted: [], busy: false, error: null, storageError: null,
};
const reminder = { event: scheduled, receivedAt: status.checkedAt, read: false, replay: true };
const receipt = { action: "presented", keys: ["codex:1:scheduled"] };

beforeEach(() => vi.stubGlobal("__TAURI_INTERNALS__", {}));
afterEach(() => { vi.unstubAllGlobals(); listeners.clear(); });

function emit(name: string, payload?: unknown) {
  act(() => listeners.get("reset-alerts-" + name)!({ payload }));
}

async function start() {
  const user = userEvent.setup();
  render(<MemoryRouter><BrowserPreferenceProvider><ResetAlerts><Routes>
    <Route path="/" element={<HomeResetSummary />} />
    <Route path="/tools" element={<ToolboxPage />} />
    <Route path="/tools/reset-alerts" element={<ResetAlertsPage />} />
  </Routes></ResetAlerts></BrowserPreferenceProvider></MemoryRouter>);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("reset_alerts", { request: { action: "start" } }));
  emit("status", status);
  return user;
}

it("前台真正显示才确认补弹，稍后查看保留首页和工具箱红点，不重复打扰", async () => {
  const user = await start();
  emit("status", { ...status, history: [reminder] });
  const home = screen.getByRole("link", { name: /1 条未读.*查看历史/ });
  home.dataset.unsaved = "true";
  emit("notice", [scheduled]);
  expect(invoke).not.toHaveBeenCalledWith("reset_alerts", { request: receipt });
  delete home.dataset.unsaved;
  await screen.findByRole("dialog");
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("reset_alerts", { request: receipt }));
  emit("status", { ...status, history: [{ ...reminder, replay: false }] });
  await user.click(screen.getByRole("button", { name: "稍后查看" }));
  emit("notice", [scheduled]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: receipt });
  await user.click(home);
  const history = within(screen.getByRole("dialog", { name: "提醒历史" }));
  expect(history.getByRole("status")).toHaveTextContent("1 条未读");
  await user.click(history.getByRole("button", { name: "关闭历史" }));
  await user.click(screen.getByRole("link", { name: "返回工具箱" }));
  const tool = screen.getByRole("link", { name: "打开额度重置提醒" });
  expect(tool).toHaveAccessibleDescription(/1 条未读提醒/);
  emit("status", { ...status, history: [{ ...reminder, read: true, replay: false }] });
  expect(tool).not.toHaveAccessibleDescription(/未读提醒/);
});

it("从首页查看预告只读这一条，停在详情页时新到的完成公告仍未读", async () => {
  const user = await start();
  emit("status", { ...status, history: [reminder] });
  await user.click(screen.getByRole("link", { name: /Codex/ }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "markRead", keys: ["codex:1:scheduled"] } });
  vi.mocked(invoke).mockClear();
  emit("status", { ...status, events: [done], history: [{ ...reminder, event: done }, { ...reminder, read: true, replay: false }] });
  expect(screen.getByRole("article")).toHaveTextContent("确认重置");
  expect(screen.getByRole("button", { name: "标为已读" })).toBeVisible();
  expect(invoke).not.toHaveBeenCalled();
});

it("编辑期间打开一批桌面提醒不会重新弹出此前已选择稍后查看的消息", async () => {
  await start();
  const draft = screen.getByRole("link", { name: /额度重置提醒/ });
  draft.dataset.unsaved = "true";
  const old = { ...reminder, event: { ...done, id: "2" }, replay: false };
  emit("status", { ...status, history: [reminder, old] });
  emit("open", "history");
  expect(screen.queryByRole("dialog")).toBeNull();
  delete draft.dataset.unsaved;
  const popup = await screen.findByRole("dialog", { name: "额度重置提醒" });
  expect(popup).toHaveTextContent("重置预告");
  expect(popup).not.toHaveTextContent("重置已完成");
});

it("历史保存各阶段快照，单条和全部已读只提交对应的未读项", async () => {
  const user = await start();
  const older = { ...reminder, replay: false };
  const latest = { ...reminder, event: done };
  const current = { ...status, events: [done] };
  emit("status", { ...current, history: [latest, older] });
  emit("open", "history");
  const history = within(screen.getByRole("dialog", { name: "提醒历史" }));
  expect(history.getByRole("status")).toHaveTextContent("2 条未读");
  const rows = history.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("重置已完成");
  expect(rows[1]).toHaveTextContent("重置预告");
  expect(within(rows[1]).queryByText("查看公告")).toBeNull();
  await user.click(within(rows[1]).getByRole("button", { name: "标为已读" }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "markRead", keys: ["codex:1:scheduled"] } });
  emit("status", { ...current, history: [latest, { ...older, read: true }] });
  await user.click(history.getByRole("button", { name: "全部标为已读" }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "markRead", keys: ["codex:1:completed"] } });
  emit("status", { ...current, history: [latest, older].map(item => ({ ...item, replay: false, read: true })) });
  expect(history.getByRole("button", { name: "全部标为已读" })).toBeDisabled();
  await user.click(history.getByRole("button", { name: "查看公告" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("article")).toHaveTextContent("确认重置");
});

it("桌面查看和前台确认只将对应提醒标为已读", async () => {
  const user = await start();
  const another = { ...reminder, event: { ...done, id: "2" } };
  emit("status", { ...status, history: [reminder, another] });
  emit("open", "codex:1:scheduled");
  expect(screen.getByRole("article")).toHaveTextContent("预计重置");
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "markRead", keys: ["codex:1:scheduled"] } });
  emit("notice", [another.event]);
  await user.click(await screen.findByRole("button", { name: "知道了" }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "markRead", keys: ["codex:2:completed"] } });
});

it("提示音默认关闭，试听不改设置，开关等待本机确认，测试提醒不写历史", async () => {
  const user = await start();
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  await user.click(screen.getByRole("button", { name: "提醒设置" }));
  expect(screen.getByText(/桌面浮窗会显示 60 秒/)).toBeVisible();
  const sound = screen.getByRole("switch", { name: "提示音" });
  expect(sound).toHaveAttribute("aria-checked", "false");
  await user.click(screen.getByRole("button", { name: "试听提示音" }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "testSound" } });
  await user.click(sound);
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "configure", enabled: true, muted: [], sound: true } });
  expect(sound).toHaveAttribute("aria-disabled", "true");
  emit("status", { ...status, sound: true });
  expect(sound).toHaveAttribute("aria-checked", "true");
  await user.click(screen.getByRole("button", { name: "完成" }));
  vi.mocked(invoke).mockClear();
  await user.click(screen.getByRole("button", { name: "测试提醒" }));
  await user.click(screen.getByRole("button", { name: "知道了" }));
  expect(invoke).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "提醒历史" }));
  expect(screen.getByText(/暂无提醒。/)).toBeVisible();
});

it("opens the selected platform from home and shows the original source and event history", async () => {
  const user = await start();
  const summary = screen.getByRole("region", { name: "额度重置动态" });
  expect(summary).toHaveTextContent(/Codex.*重置预告.*Gemini.*重置已完成.*Claude Code.*重置卡已发放/);
  expect(summary).toHaveTextContent(/2099\/12\/\d+ \d+:\d+ 前/);
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(within(summary).getByRole("link", { name: /Codex/ }));
  expect(screen.getByRole("button", { name: "Codex" })).toHaveAttribute("aria-pressed", "true");
  const detail = () => within(screen.getByRole("article", { name: "公告详情" }));
  expect(detail().getByText("预计重置")).toHaveTextContent(/前/);
  await user.click(detail().getByText("公告原帖"));
  expect(openExternalUrl).toHaveBeenCalledWith(scheduled.sourceUrl, "system");
  const records = within(screen.getByRole("group", { name: "选择公告" }));
  const first = records.getByRole("button", { name: /重置预告/ });
  first.focus();
  await user.keyboard("{ArrowDown}");
  expect(records.getByRole("button", { name: /上一次 Codex/ })).toHaveFocus();
  expect(detail().getByText("确认重置")).toBeVisible();
  await user.keyboard("{ArrowUp}");
  expect(first).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Gemini" }));
  expect(screen.queryByText(/上一次 Codex/)).toBeNull();
  expect(detail().getByText("Antigravity")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Claude Code" }));
  expect(detail().getByText(/自行兑换/)).toBeVisible();
  expect(detail().queryByText("公告原帖")).toBeNull();
  await user.click(detail().getByText("AI 哨兵详情"));
  expect(openExternalUrl).toHaveBeenCalledWith("https://airesetalert.com/reset/1/", "system");
});

it("filters reset cards, recovers from an empty filter and only marks a reset complete after confirmation", async () => {
  const user = await start();
  emit("status", { ...status, events: [{ ...scheduled, forecastAt: "2001-01-01T12:00:00Z" }, status.events[2]] });
  await user.click(screen.getByRole("link", { name: /Codex/ }));
  expect(screen.getByText(/等待公告确认/)).toBeVisible();
  await user.selectOptions(screen.getByLabelText("公告类型"), "reset_card");
  await user.click(screen.getByRole("button", { name: "查看全部公告" }));
  expect(screen.getByText(/等待公告确认/)).toBeVisible();
  emit("status", { ...status, events: [done, status.events[2]] });
  expect(screen.getByText("确认重置")).toBeVisible();
  await user.selectOptions(screen.getByLabelText("公告类型"), "reset_card");
  expect(screen.getByText(/自行兑换/)).toBeVisible();
});

it("explains the feed before opt-in and keeps a one-time check separate", async () => {
  const user = await start();
  emit("status", { ...status, checkedAt: 0, enabled: false, events: [] });
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  expect(screen.getByText(/不读取你的个人额度/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "仅检查一次" }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "refresh" } });
  await user.click(screen.getByRole("button", { name: "开启自动检查" }));
  expect(invoke).toHaveBeenLastCalledWith("reset_alerts", { request: { action: "configure", enabled: true, muted: [] } });
  emit("hint", "请在 15 秒后再刷新");
  expect(screen.getByRole("status")).toHaveTextContent("请在 15 秒后再刷新");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("retains cache on failure, supports per-tool muting and allows manual checks while paused", async () => {
  const user = await start();
  emit("status", { ...status, error: "连接失败" });
  await user.click(screen.getByText("仅缓存"));
  expect(screen.getByRole("alert")).toHaveTextContent("当前显示本机缓存");
  await user.click(screen.getByRole("button", { name: "提醒设置" }));
  await user.click(screen.getByRole("switch", { name: "Gemini 弹窗" }));
  expect(invoke).toHaveBeenCalledWith("reset_alerts", { request: { action: "configure", enabled: true, muted: ["antigravity"] } });
  emit("status", { ...status, muted: ["antigravity"] });
  await user.click(screen.getByRole("switch", { name: "自动检查" }));
  expect(invoke).toHaveBeenCalledWith("reset_alerts", { request: { action: "configure", enabled: false, muted: ["antigravity"] } });
  emit("status", { ...status, enabled: false });
  expect(screen.getByRole("switch", { name: "Codex 弹窗" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "完成" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "立即刷新" }));
  expect(invoke).toHaveBeenCalledWith("reset_alerts", { request: { action: "refresh" } });
});

it("defers a foreground popup during editing, then opens the tracker and can test both surfaces", async () => {
  const user = await start();
  const draft = screen.getByRole("link", { name: /额度重置提醒/ });
  draft.dataset.unsaved = "true";
  emit("notice", [done]);
  expect(screen.queryByRole("dialog")).toBeNull();
  delete draft.dataset.unsaved;
  const dialog = await screen.findByRole("dialog", { name: "额度重置提醒" });
  expect(dialog).toHaveTextContent("Codex · 重置已完成");
  await user.click(within(dialog).getByRole("button", { name: "查看记录" }));
  await user.click(screen.getByRole("button", { name: "测试提醒" }));
  await user.click(screen.getByRole("button", { name: "测试桌面浮窗" }));
  expect(invoke).toHaveBeenCalledWith("reset_alerts", { request: { action: "testDesktop" } });
  emit("test-visible");
  expect(screen.getByText(/测试浮窗已显示/)).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the editor on a desktop click, and navigates when free", async () => {
  await start();
  const draft = screen.getByRole("link", { name: /额度重置提醒/ });
  draft.dataset.unsaved = "true";
  emit("open");
  expect(screen.getByRole("status")).toHaveTextContent("请先保存");
  expect(draft).toBeVisible();
  delete draft.dataset.unsaved;
  emit("open");
  expect(screen.getByRole("heading", { name: "额度重置提醒" })).toBeVisible();
});

it("桌面浮窗按公告定位，同一条再次点击也能从别的详情切回", async () => {
  const user = await start();
  emit("open", "codex:2");
  const detail = screen.getByRole("article", { name: "公告详情" });
  expect(detail).toHaveTextContent("上一次 Codex 重置");
  await user.click(screen.getByRole("button", { name: /重置预告/ }));
  expect(screen.getByRole("article")).toHaveTextContent("预计重置");
  emit("open", "codex:2");
  expect(screen.getByRole("article")).toHaveTextContent("上一次 Codex 重置");
  expect(screen.getByRole("button", { name: /上一次 Codex/ })).toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("article")).toHaveTextContent("预计重置");
  const settings = screen.getByRole("button", { name: "提醒设置" });
  settings.focus();
  emit("open", "codex:2");
  expect(screen.getByRole("article")).toHaveTextContent("上一次 Codex 重置");
  expect(settings).toHaveFocus();
});

it("connects both desktop controls to the dedicated window command", () => {
  render(<DesktopNotice />);
  fireEvent.click(screen.getByText("查看"));
  expect(invoke).toHaveBeenCalledWith("reset_popup_action", { action: "open" });
  fireEvent.click(screen.getByLabelText("关闭提醒"));
  expect(invoke).toHaveBeenCalledWith("reset_popup_action", { action: "close" });
});

it("首次同步失败与确实没有公告是不同状态", async () => {
  const user = await start();
  emit("status", { ...status, checkedAt: 0, error: "网络不可用", events: [] });
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  expect(screen.getByText("暂时无法获取公告")).toBeVisible();
  expect(screen.queryByText("暂无重置公告")).toBeNull();
  emit("status", { ...status, events: [] });
  expect(screen.getByText("暂无重置公告")).toBeVisible();
});

it("翻页后首条新记录获得焦点，可继续用方向键浏览，并统计当前筛选", async () => {
  const user = await start();
  const events = [scheduled, ...Array.from({ length: 29 }, (_, i) => ({ ...done, id: String(i + 2), occasion: "第" + (i + 2) + "条" }))];
  emit("status", { ...status, events });
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  expect(screen.getByText("共 30 条公告 · 1 条预告")).toBeVisible();
  const more = screen.getByRole("button", { name: "查看更多" });
  more.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: /第25条/ })).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("button", { name: /第26条/ })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Gemini" }));
  expect(screen.getByText("共 0 条公告")).toBeVisible();
});

it("配置确认前不接受旧状态的第二个开关请求，失败仍能重试", async () => {
  const user = await start();
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  await user.click(screen.getByRole("button", { name: "提醒设置" }));
  const toggle = screen.getByRole("switch", { name: "自动检查" });
  const codex = screen.getByRole("switch", { name: "Codex 弹窗" });
  let reject!: (reason: string) => void;
  vi.mocked(invoke).mockClear().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await user.click(toggle);
  expect(toggle).toHaveFocus();
  await user.click(codex);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(screen.getByText("正在保存提醒设置…")).toBeVisible();
  await act(async () => reject("无法写入设置"));
  expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("无法写入设置");
  expect(toggle).toHaveAttribute("aria-checked", "true");
  await user.click(toggle);
  emit("status", { ...status, enabled: false });
  expect(codex).toBeDisabled();
});

it("用户静音后不弹出积压的该平台公告，全部静音后只同步", async () => {
  const user = await start();
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  await user.click(screen.getByRole("button", { name: "提醒设置" }));
  emit("notice", [done]);
  await user.click(screen.getByRole("switch", { name: "Codex 弹窗" }));
  emit("status", { ...status, muted: ["codex"] });
  emit("status", { ...status, muted: ["codex", "antigravity", "claude-code"] });
  expect(within(screen.getByRole("dialog")).getByText(/仅同步/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "完成" }));
  emit("notice", [done]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("新公告插入首页后第24条仍可由键盘继续浏览", async () => {
  const user = await start();
  const events = Array.from({ length: 29 }, (_, i) => ({ ...done, id: String(i + 1), occasion: "第" + (i + 1) + "条" }));
  emit("status", { ...status, events });
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  const current = screen.getByRole("button", { name: /第24条/ });
  await user.click(current);
  emit("status", { ...status, events: [{ ...scheduled, id: "new" }, ...events] });
  expect(current).toHaveFocus();
  expect(current.tabIndex).toBe(0);
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("button", { name: /第25条/ })).toHaveFocus();
});

it("从单条提醒进入对应平台的具体公告，包括第二页", async () => {
  const user = await start();
  const events = Array.from({ length: 32 }, (_, i) => ({ ...done, id: "event/" + i, occasion: "合成公告" + i }));
  emit("status", { ...status, events });
  emit("notice", [events[30]]);
  await user.click(await screen.findByRole("button", { name: "查看记录" }));
  expect(screen.getByRole("article", { name: "公告详情" })).toHaveTextContent("合成公告30");
  expect(screen.getByRole("button", { name: /合成公告30/ })).toHaveAttribute("aria-pressed", "true");
});

it("同一条公告由预告变为完成时只提醒一次，不会被迟到的预告改回", async () => {
  const user = await start();
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  await user.click(screen.getByRole("button", { name: "提醒设置" }));
  emit("notice", [scheduled]);
  emit("status", { ...status, events: [status.events[3], done] });
  emit("notice", [done, scheduled]);
  await user.click(screen.getByRole("button", { name: "完成" }));
  const popup = await screen.findByRole("dialog");
  expect(popup).toHaveTextContent("重置已完成");
  expect(popup).not.toHaveTextContent("重置预告");
  expect(within(popup).getAllByText(/Codex/)).toHaveLength(1);
  await user.click(within(popup).getByRole("button", { name: "查看记录" }));
  expect(screen.getByRole("article")).not.toHaveTextContent("上一次 Codex");
});

it("查看不在缓存中的排队公告会明确告知，避免把其他记录当作原公告", async () => {
  const user = await start();
  emit("notice", [done]);
  emit("status", { ...status, events: [status.events[3]] });
  await user.click(await screen.findByRole("button", { name: "查看记录" }));
  expect(await screen.findByText(/该公告已不在记录中/)).toBeVisible();
  expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute("aria-pressed", "true");
});

it("键盘选中的记录移出缓存时，焦点跟随新的选中项", async () => {
  const user = await start();
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  await user.click(screen.getByRole("button", { name: /上一次 Codex/ }));
  emit("status", { ...status, events: [scheduled] });
  expect(screen.getByRole("button", { name: /重置预告/ })).toHaveFocus();
});

it("关闭自动检查遇到写入错误时说明重启风险，重试保存无需重新开启", async () => {
  const user = await start();
  const failed = { ...status, enabled: false, storageError: "无法保存重置提醒设置和缓存" };
  emit("status", failed);
  const link = screen.getByRole("link", { name: /额度重置提醒/ });
  expect(link).toHaveTextContent("设置未保存");
  await user.click(link);
  await user.click(screen.getByRole("button", { name: "提醒设置" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("alert")).toHaveTextContent(/仅本次运行生效.*重启后.*联网/);
  vi.mocked(invoke).mockClear();
  await user.click(dialog.getByRole("button", { name: "重试保存" }));
  expect(invoke).toHaveBeenCalledExactlyOnceWith("reset_alerts", { request: { action: "configure", enabled: false, muted: [] } });
  emit("status", { ...failed, storageError: null });
  expect(dialog.queryByRole("alert")).toBeNull();
  expect(dialog.getByRole("switch", { name: "自动检查" })).toHaveAttribute("aria-checked", "false");
});

it("无法读取既有缓存时不提供覆盖写入的重试按钮", async () => {
  const user = await start();
  emit("status", { ...status, enabled: false, events: [], storageError: "提醒缓存损坏", cacheReadFailed: true });
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  expect(screen.getByRole("alert")).toHaveTextContent("提醒缓存损坏");
  expect(screen.queryByRole("button", { name: "重试保存" })).toBeNull();
});

it("到达预计时间后，不刷新也能同步更新列表和详情", async () => {
  const user = await start();
  const soon = { ...scheduled, forecastAt: new Date(Date.now() + 15_000).toISOString() };
  emit("status", { ...status, enabled: false, events: [soon] });
  await user.click(screen.getByRole("link", { name: /额度重置提醒/ }));
  vi.useFakeTimers();
  try {
    emit("status", { ...status, enabled: false, events: [{ ...soon, forecastAt: new Date(Date.now() + 10_000).toISOString() }] });
    act(() => { vi.advanceTimersByTime(31_000); });
    expect(screen.getByRole("button", { name: /重置预告/ })).toHaveTextContent("待确认");
    expect(screen.getByRole("article")).toHaveTextContent("等待公告确认");
  } finally { vi.useRealTimers(); }
});
