import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { RemoteImage } from "./RemoteImage";

it("点击图文链接中的加载按钮只同意请求这张图", async () => {
  const follow = vi.fn();
  render(<a href="#other" onClick={follow}><RemoteImage src="https://example.org/p.png" /></a>);
  await userEvent.click(screen.getByRole("button"));
  expect(follow).not.toHaveBeenCalled();
  expect(screen.getByRole("img")).toBeVisible();
});

it("仅点击后才能请求对应图片，来源变化不会沿用之前的选择", async () => {
  const user = userEvent.setup();
  const view = render(<RemoteImage alt="图示" src="https://example.org/image.png?x=1" />);
  expect(screen.queryByRole("img")).toBeNull();
  await user.click(screen.getByRole("button", { name: /加载外部图片.*example.org/ }));
  expect(screen.getByRole("img")).toHaveAttribute("referrerpolicy", "no-referrer");
  fireEvent.error(screen.getByRole("img"));
  await user.click(screen.getByRole("button", { name: /加载失败，重试/ }));
  view.rerender(<RemoteImage src="https://example.org/other.png" />);
  expect(screen.queryByRole("img")).toBeNull();
  view.rerender(<RemoteImage src="file:///invalid" />);
  expect(screen.queryByRole("button")).toBeNull();
});
