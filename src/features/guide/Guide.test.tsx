import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { FeatureGuide, Guide, GuideSettings, HoverTips } from "./Guide";
import { tip } from "./tips";

beforeEach(() => {
  vi.stubGlobal("localStorage", window.sessionStorage);
});

afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

function renderTour(path = "/") {
  return render(<StrictMode><MemoryRouter initialEntries={[path]}>
    <aside className="app-sidebar"><a {...tip("/bookmarks")}>书签</a></aside>
    <Guide>
      <Routes>
        <Route path="/" element={<h1>首页</h1>} />
        <Route path="/bookmarks" element={<>
          <button {...tip("import")}>导入 HTML</button>
          <label data-tour="bookmark-search">搜索书签<input /></label>
          <button {...tip("finder")}>智能寻签</button>
        </>} />
        <Route path="/settings" element={<><select data-tour="browser" aria-label="默认浏览器" /><GuideSettings /></>} />
      </Routes>
    </Guide>
  </MemoryRouter></StrictMode>);
}

it("跨页定位书签和浏览器，支持上一步、完成和从设置重看", async () => {
  const user = userEvent.setup();
  renderTour();
  await user.click(screen.getByText("进入书签"));
  expect(await screen.findByText("导入 HTML")).toBeVisible();
  await user.click(screen.getByText("上一步"));
  expect(await screen.findByText("首页")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "打开书签页" }));
  await user.click(screen.getByText("下一步"));
  expect(screen.getByText("记得几个字就能找")).toBeVisible();
  await user.click(screen.getByText("下一步"));
  await user.click(screen.getByText("去设置"));
  expect(await screen.findByLabelText("默认浏览器")).toBeVisible();
  await user.click(screen.getByText("上一步"));
  expect(await screen.findByText("智能寻签")).toBeVisible();
  await user.click(screen.getByText("去设置"));
  await user.click(screen.getByText("完成"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByText("重看引导"));
  await user.click(screen.getByText("进入书签"));
  expect(await screen.findByText("导入 HTML")).toBeVisible();
  await user.click(screen.getByText("上一步"));
  expect(await screen.findByText("重看引导")).toBeVisible();
});

it("点击高亮搜索框后交还焦点，退出引导且留在书签页", async () => {
  const user = userEvent.setup();
  renderTour();
  await user.click(screen.getByText("进入书签"));
  await user.click(screen.getByText("下一步"));
  await user.click(screen.getByRole("button", { name: "试一试" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("搜索书签")).toHaveFocus();
});

const repeat = () => screen.getByRole("switch", { name: "下次仍显示" });
const master = () => screen.getByRole("switch", { name: "新手引导" });

function renderFeature(name: "tools" | "skills") {
  return render(<StrictMode><MemoryRouter initialEntries={["/" + name]}>
    <Guide><FeatureGuide name={name} /><button data-tour="skill-import">链接导入</button>
      <div data-tour="tool-categories" role="group"><button>阅读与语言</button></div>
      <div data-tour="tool-search"><input aria-label="搜索工具" /></div>
    </Guide>
  </MemoryRouter></StrictMode>);
}

it("书签默认只引导一次，重看后可改为下次启动显示，Esc 保留选择", async () => {
  const user = userEvent.setup();
  const first = renderTour();
  expect(repeat()).not.toBeChecked();
  await user.click(screen.getByText("跳过"));
  first.unmount();
  const second = renderTour();
  expect(screen.queryByRole("dialog")).toBeNull();
  second.unmount();
  const settings = renderTour("/settings");
  await user.click(screen.getByText("重看引导"));
  await user.click(repeat());
  await user.click(screen.getByText("进入书签"));
  expect(repeat()).toBeChecked();
  await user.click(screen.getByText("跳过"));
  settings.unmount();
  const third = renderTour();
  expect(repeat()).toBeChecked();
  await user.click(repeat());
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  third.unmount();
  renderTour();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("功能引导逐项记忆，完成、跳过和点击高亮都保留选择", async () => {
  const user = userEvent.setup();
  const first = renderFeature("tools");
  expect(repeat()).not.toBeChecked();
  await user.click(repeat());
  await user.click(screen.getByText("下一步"));
  expect(repeat()).toBeChecked();
  await user.click(screen.getByText("完成"));
  first.unmount();
  const skills = renderFeature("skills");
  expect(repeat()).not.toBeChecked();
  await user.click(screen.getByText("跳过"));
  skills.unmount();
  const again = renderFeature("tools");
  expect(repeat()).toBeChecked();
  await user.click(repeat());
  await user.click(screen.getByText("下一步"));
  await user.click(screen.getByRole("button", { name: "试一试" }));
  expect(screen.getByLabelText("搜索工具")).toHaveFocus();
  again.unmount();
  renderFeature("tools");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("总开关暂停全部自动引导，不清除重复偏好，也不影响悬停提示", async () => {
  const user = userEvent.setup();
  localStorage.setItem("fangcun.guide.startup", "always");
  localStorage.setItem("fangcun.guide.tour.tools", "always");
  const settings = renderTour("/settings");
  await user.click(master());
  expect(screen.getByText("重看引导")).toBeDisabled();
  expect(screen.getByRole("switch", { name: "悬停提示" })).toBeChecked();
  settings.unmount();
  const home = renderTour();
  expect(screen.queryByRole("dialog")).toBeNull();
  home.unmount();
  const disabled = renderFeature("tools");
  expect(screen.queryByRole("dialog")).toBeNull();
  disabled.unmount();
  const enable = renderTour("/settings");
  expect(master()).not.toBeChecked();
  await user.click(master());
  enable.unmount();
  const startup = renderTour();
  expect(repeat()).toBeChecked();
  startup.unmount();
  renderFeature("tools");
  expect(repeat()).toBeChecked();
});

it("重看时立即显示书签，旧记录的功能下次进入才重播，保留单项重复偏好", async () => {
  const user = userEvent.setup();
  localStorage.setItem("fangcun.guide.tour.tools", "1");
  localStorage.setItem("fangcun.guide.tour.skills", "always");
  const seen = renderFeature("tools");
  expect(screen.queryByRole("dialog")).toBeNull();
  seen.unmount();
  const settings = renderTour("/settings");
  await user.click(screen.getByText("重看引导"));
  expect(screen.getByText("进入书签")).toBeVisible();
  await user.click(screen.getByText("跳过"));
  expect(screen.queryByRole("dialog")).toBeNull();
  settings.unmount();
  const tools = renderFeature("tools");
  expect(screen.getByText("按分类逛工具箱")).toBeVisible();
  expect(repeat()).not.toBeChecked();
  tools.unmount();
  renderFeature("skills");
  expect(repeat()).toBeChecked();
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
  const view = <MemoryRouter initialEntries={["/settings"]}>
    <Guide><GuideSettings /><HoverTips /><button {...tip("finder")}>智能寻签</button></Guide>
  </MemoryRouter>;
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
