import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { BookmarkIconPreview, LocalBookmarkIcon } from "./BookmarkIcon";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

it("本地图标正常显示，解码失败显示站点首字", () => {
  const { container } = render(<LocalBookmarkIcon src={png} fallback={<span>A</span>} />);
  const icon = container.querySelector("img")!;
  expect(icon).toHaveAttribute("src", png);
  fireEvent.error(icon);
  expect(screen.getByText("A")).toBeVisible();
  expect(container.querySelector("img")).toBeNull();
});

it("编辑时损坏的内嵌图标仅显示本地提示，另一张图标仍能预览", () => {
  const { container, rerender } = render(<BookmarkIconPreview src="data:image/png;base64,iVBORw0KGgo=" />);
  fireEvent.error(screen.getByRole("img", { name: "网站图标" }));
  expect(container.querySelector("img,button")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("本地图标无法显示");
  rerender(<BookmarkIconPreview src={png} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("img", { name: "网站图标" })).toHaveAttribute("src", png);
});

it.each([
  "data:image/svg+xml;base64,PHN2Zy8+", "data:image/png;base64,PHN2Zy8+", "file:///tmp/icon.png",
  "https://user@example.org/site.ico", "//example.org/site.png", "icons/icon.png",
])("不支持的图标源不产生图片请求，也不提供联网入口 %s", src => {
  const { container } = render(<><LocalBookmarkIcon src={src} /><BookmarkIconPreview src={src} /></>);
  expect(container.querySelector("img,button")).toBeNull();
});

it("仅为当前网站的本次预览请求图片，地址变化时收起", async () => {
  const user = userEvent.setup();
  const first = "https://icons.example/site.ico?variant=dark";
  const { rerender } = render(<BookmarkIconPreview src={first} />);
  expect(screen.queryByText(/variant/)).toBeNull();
  const load = screen.getByRole("button", { name: "加载网站图标" });
  load.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("img")).toHaveAttribute("src", first);
  expect(load).toHaveFocus();
  rerender(<BookmarkIconPreview src="https://icons.example/second.ico" />);
  expect(screen.queryByRole("img")).toBeNull();
  rerender(<BookmarkIconPreview src={first} />);
  expect(screen.queryByRole("img")).toBeNull();
});
