import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SelectionBar } from "./SelectionBar";
import { startTranslation } from "./translationService";
import { listen } from "@tauri-apps/api/event";

const startDragging = vi.fn().mockResolvedValue(undefined);
const startResizeDragging = vi.fn().mockResolvedValue(undefined);

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./translationService", () => ({ startTranslation: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ startDragging, startResizeDragging }) }));
beforeEach(() => {
  vi.resetAllMocks(); vi.mocked(invoke).mockResolvedValue("quadrotor");
  startDragging.mockResolvedValue(undefined); startResizeDragging.mockResolvedValue(undefined);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(startTranslation).mockReturnValue({ result: Promise.resolve("四旋翼飞行器"), cancel: vi.fn().mockResolvedValue(undefined) });
});

it("does not request anything until the user chooses an action", async () => {
  render(<SelectionBar />);
  expect(invoke).not.toHaveBeenCalled();
  expect(startTranslation).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "翻译" })).toHaveAttribute("title", "翻译所选文字");
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "translate" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  expect(screen.queryByText("quadrotor")).not.toBeInTheDocument();
  expect(screen.getByLabelText("目标语言")).toHaveValue("zh");
  expect(invoke).toHaveBeenCalledWith("selection_bar_resize", expect.objectContaining({ height: expect.any(Number) }));
  expect(invoke).not.toHaveBeenCalledWith("open_translation_popup");
});
it("pins the expanded window without changing the translation target", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => command === "set_selection_bar_pinned" ? true : "quadrotor");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await screen.findByText("四旋翼飞行器");
  fireEvent.click(screen.getByRole("button", { name: "固定浮窗" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_selection_bar_pinned", { pinned: true }));
  expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("目标语言")).toHaveValue("zh");
});
it("clears a pinned old result when a new selection is detected", async () => {
  let resetListener: ((event: { payload: boolean }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: boolean }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => command === "set_selection_bar_pinned" ? true : "quadrotor");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "固定浮窗" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true"));
  const resizeCalls = vi.mocked(invoke).mock.calls.filter(([command]) => command === "selection_bar_resize").length;

  act(() => resetListener?.({ payload: true }));

  expect(screen.queryByText("四旋翼飞行器")).not.toBeInTheDocument();
  expect(await screen.findByText("已获取新选区")).toBeInTheDocument();
  expect(screen.getByLabelText("目标语言")).toHaveValue("zh");
  expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true");
  expect(startTranslation).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "取消固定浮窗" })).toHaveAttribute("aria-pressed", "true");
  expect(startTranslation).toHaveBeenCalledTimes(2);
  expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "selection_bar_resize")).toHaveLength(resizeCalls);
});
it("automatically translates new selections only after explicit opt-in", async () => {
  let resetListener: ((event: { payload: boolean }) => void) | undefined;
  vi.mocked(listen).mockImplementation(async (_event, handler) => {
    resetListener = handler as (event: { payload: boolean }) => void;
    return () => undefined;
  });
  vi.mocked(invoke).mockImplementation(async (command) => command === "set_selection_bar_pinned" ? true : "quadrotor");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "固定浮窗" }));
  const autoButton = await screen.findByRole("button", { name: "开启自动翻译" });
  fireEvent.click(autoButton);
  expect(screen.getByRole("button", { name: "关闭自动翻译" })).toHaveAttribute("aria-pressed", "true");

  act(() => resetListener?.({ payload: true }));

  await waitFor(() => expect(startTranslation).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("已获取新选区")).not.toBeInTheDocument();
  expect(await screen.findByText("四旋翼飞行器")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "关闭自动翻译" })).toHaveAttribute("aria-pressed", "true");
});
it("uses native window movement and resize gestures", async () => {
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await screen.findByText("四旋翼飞行器");
  fireEvent.mouseDown(screen.getByTitle("按住拖动浮窗"), { button: 0 });
  fireEvent.mouseDown(screen.getByRole("button", { name: "调整浮窗大小" }), { button: 0 });
  expect(startDragging).toHaveBeenCalledOnce();
  expect(startResizeDragging).toHaveBeenCalledWith("SouthEast");
});
it("offers dictionary and dismiss actions without reading the clipboard", async () => {
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "查词" }));
  await screen.findByText("四旋翼飞行器");
  expect(screen.getByText("quadrotor")).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "dictionary" });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(invoke).toHaveBeenCalledWith("selection_bar_action", { action: "dismiss" });
});
it("shows a failure rather than implying translation succeeded", async () => {
  vi.mocked(invoke).mockRejectedValue("选区已失效，请重新选择");
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("选区已失效");
});

it("cancels a dismissed result and ignores late output", async () => {
  let finish!: (text: string) => void;
  const cancel = vi.fn().mockResolvedValue(undefined);
  vi.mocked(startTranslation).mockReturnValue({ result: new Promise((resolve) => { finish = resolve; }), cancel });
  render(<SelectionBar />);
  fireEvent.click(screen.getByRole("button", { name: "翻译" }));
  await waitFor(() => expect(startTranslation).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "关闭浮条" }));
  await act(async () => { finish("不应显示的旧结果"); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(screen.queryByText("不应显示的旧结果")).not.toBeInTheDocument();
});
