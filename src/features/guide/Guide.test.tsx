import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Guide, HoverTips } from "./Guide";
import { tip } from "./tips";

beforeEach(() => {
  vi.stubGlobal("localStorage", window.sessionStorage);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("首次启动可跳过，重启不再打扰，仍能从设置重看并更改启动偏好", async () => {
  const user = userEvent.setup();
  const first = render(<StrictMode><Guide /></StrictMode>);
  await user.click(screen.getByText("下一步"));
  expect(screen.getByText("随时找，随手存")).toBeVisible();
  await user.click(screen.getByText("上一步"));
  await user.click(screen.getByText("跳过"));
  first.unmount();
  const second = render(<><Guide /><Guide manual /></>);
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByText("重看引导"));
  await user.click(screen.getByRole("switch", { name: "每次启动显示" }));
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.getByRole("combobox")).toHaveValue("always");
  second.unmount();
  const third = render(<Guide />);
  for (let i = 0; i < 4; i++) await user.click(screen.getByText("下一步"));
  await user.click(screen.getByText("完成"));
  expect(screen.queryByRole("dialog")).toBeNull();
  third.unmount();
  const fourth = render(<Guide />);
  expect(screen.getByRole("dialog")).toBeVisible();
  fourth.unmount();
  const settings = render(<Guide manual />);
  await user.selectOptions(screen.getByRole("combobox"), "once");
  settings.unmount();
  render(<Guide />);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("短暂划过不弹提示，悬停或键盘聚焦可查看，按 Escape 可收起", async () => {
  const user = userEvent.setup();
  render(<><HoverTips /><button {...tip("finder")}>智能寻签</button></>);
  const button = screen.getByRole("button");
  await user.hover(button);
  await user.unhover(button);
  expect(screen.queryByRole("tooltip")).toBeNull();
  await user.hover(button);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("先在本机找");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).toBeNull();
  await user.unhover(button);
  await user.tab();
  expect(await screen.findByRole("tooltip")).toHaveTextContent("先在本机找");
  await user.tab();
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("关闭悬停提示立即生效，重启保留，仍可重看导览和重新开启提示", () => {
  vi.useFakeTimers();
  const view = <><Guide manual /><HoverTips /><button {...tip("finder")}>智能寻签</button></>;
  const first = render(view);
  const toggle = () => screen.getByRole("switch", { name: "悬停提示" });
  const hover = () => {
    fireEvent.mouseOver(screen.getByText("智能寻签"));
    act(() => { vi.advanceTimersByTime(600); });
  };
  expect(toggle()).toBeChecked();
  hover();
  expect(screen.getByRole("tooltip")).toBeVisible();
  fireEvent.click(toggle());
  expect(screen.queryByRole("tooltip")).toBeNull();
  hover();
  expect(screen.queryByRole("tooltip")).toBeNull();
  first.unmount();

  render(view);
  expect(toggle()).not.toBeChecked();
  hover();
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.click(screen.getByText("重看引导"));
  fireEvent.click(screen.getByText("跳过"));
  fireEvent.click(toggle());
  hover();
  expect(screen.getByRole("tooltip")).toBeVisible();
});
