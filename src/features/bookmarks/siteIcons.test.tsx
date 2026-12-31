import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { readDir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { BookmarksRepository } from "./BookmarksRepository";
import { LocalBookmarkIcon } from "./BookmarkIcon";
import { SiteIconProgress } from "./FillSiteIcons";
import { cachedIcon, iconBatch, iconHost, cacheNewBookmarkIcon } from "./siteIcons";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({ appCacheDir: async () => "/cache" }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: vi.fn(), readDir: vi.fn(), readTextFile: vi.fn(), writeTextFile: vi.fn(),
}));

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const item = (url: string, faviconUrl = "") => ({ url, faviconUrl, folderName: "", tags: [], description: "", title: "资料" });
const rows = (...hosts: string[]) => hosts.map(host => item("https://" + host));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("crypto", { subtle: { digest: async (_: string, bytes: Uint8Array) => bytes } });
  vi.mocked(readDir).mockResolvedValue([{ name: "site-icon-612e6f7267.txt", isFile: true, isDirectory: false, isSymlink: false }]);
  vi.mocked(readTextFile).mockResolvedValue(png);
  vi.mocked(invoke).mockResolvedValue(new ArrayBuffer(80));
  vi.stubGlobal("Image", class { naturalWidth = 32; naturalHeight = 32; async decode() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(png);
});
afterEach(() => {
  iconBatch.dismiss();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("旧书签仅从本机读取缓存，未命中时浏览页面不会联网", async () => {
  const view = render(<>
    <LocalBookmarkIcon url="https://a.org/path" src="https://old.example.org/favicon.png" />
    <LocalBookmarkIcon url="https://empty.example.org/" src={null} />
  </>);
  await waitFor(() => expect(view.container.querySelector("img")).toHaveAttribute("src", png));
  expect(readTextFile).toHaveBeenCalledWith("/cache/site-icon-612e6f7267.txt");
  expect(invoke).not.toHaveBeenCalled();
});

it("新书签写入成功才获取图标，既不发送页面地址也不请求旧的第三方图标", async () => {
  const writeRecord = vi.fn().mockRejectedValueOnce(new Error("写入失败")).mockResolvedValue(undefined);
  const repo = new BookmarksRepository({ execute: vi.fn(), select: vi.fn(), writeRecord }, () => "id");
  const input = item("https://Save.example.org/path?private=1#section", "https://third.example.org/i");
  await expect(repo.createBookmark(input)).rejects.toThrow("写入失败");
  expect(invoke).not.toHaveBeenCalled();
  await repo.createBookmark(input);
  await waitFor(() => expect(cachedIcon("save.example.org")).toBe(png));
  expect(invoke).toHaveBeenCalledExactlyOnceWith("fetch_bookmark_icon", { host: "save.example.org" });
  expect(writeTextFile).toHaveBeenCalledOnce();
  expect(writeRecord).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ url: input.url, faviconUrl: input.faviconUrl }) }));
  await cacheNewBookmarkIcon(input);
  expect(invoke).toHaveBeenCalledOnce();
});

it("同一网站合并请求，跳过内嵌图标，网络失败后只重试缺失项", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("offline"));
  const list = rows("missing.org/a", "missing.org/b", "saved.org", "inline.org");
  list[3].faviconUrl = png;
  await iconBatch.start(list);
  expect(iconBatch.snapshot()).toMatchObject({ total: 2, done: 2, failed: 1 });
  const progress = render(<SiteIconProgress />);
  expect(progress.getByRole("status")).toHaveTextContent("上次补全（4 条书签）");
  expect(progress.getByRole("status")).toHaveTextContent("已缓存 1 个网站的图标，1 个未获取");
  progress.unmount();
  expect(invoke).toHaveBeenCalledTimes(2);
  await iconBatch.start(list);
  expect(iconBatch.snapshot()).toMatchObject({ total: 1, done: 1, failed: 0 });
  expect(invoke).toHaveBeenCalledTimes(3);
});

it("批量补全可停止，已发出的请求结束后不再启动后续请求", async () => {
  let finish!: (value: ArrayBuffer) => void;
  const response = new Promise<ArrayBuffer>(resolve => { finish = resolve; });
  vi.mocked(invoke).mockReturnValue(response);
  const pending = iconBatch.start(rows(...Array.from({ length: 12 }, (_, i) => `test${i}.org`)));
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(4));
  iconBatch.stop();
  finish(new ArrayBuffer(80));
  await pending;
  expect(invoke).toHaveBeenCalledTimes(4);
  expect(iconBatch.snapshot()).toMatchObject({ running: false, stopped: true, done: 4 });
});

it("写入缓存失败不误报成功，可再次尝试", async () => {
  vi.mocked(writeTextFile).mockRejectedValueOnce(new Error("disk"));
  const input = item("https://retry.example.org/");
  expect(await cacheNewBookmarkIcon(input)).toBe(false);
  expect(cachedIcon("retry.example.org")).toBe("");
  expect(await cacheNewBookmarkIcon(input)).toBe(true);
});

it.each(["http://localhost", "https://printer.local", "http://192.168.0.1", "https://[::1]",
  "file:///test", "https://site.org:8080", "https://user@site.org", "not-a-url"])("跳过本地、带凭据或不支持的网址 %s", url => {
  expect(iconHost(url)).toBe("");
});
