import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { BookmarkFinder, shortlist } from "./BookmarkFinder";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: (hit: unknown) => void;
    constructor(handler: (hit: unknown) => void) { this.onmessage = handler; }
  },
}));
const items = ["ColorKit", "Palette"].map((title) => ({
  title, id: title, url: "https://example.org/private?q=secret", normalizedUrl: "", description: "https://example.org/private",
  faviconUrl: null, tags: [], folderId: null, folderName: null, createdAt: "", updatedAt: "",
}));

it("从用途找英文书签，限制候选数量并排除无关条目", () => {
  expect(shortlist(items, new Map(), ["论文"])).toHaveLength(0);
  expect(shortlist(Array(20).fill(items[0]), new Map(), ["帮我找配色网站"])).toHaveLength(12);
});

it("本地候选不加载远程图标", async () => {
  const user = userEvent.setup();
  const { container } = render(<BookmarkFinder items={items.map(item => ({
    ...item, faviconUrl: "https://icons.example/site.ico",
  }))} initial="配色" folders={new Map()} onOpen={vi.fn()} />);
  await user.click(screen.getByText("找书签"));
  expect(await screen.findByText("ColorKit")).toBeVisible();
  expect(container.querySelector("img")).toBeNull();
});

it("确认前只在本地筛选，排除项和网址路径不发送，结果按本地书签打开", async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  render(<BookmarkFinder items={items} initial="配色" folders={new Map()} onOpen={open} />);
  await user.click(screen.getByText("找书签"));
  expect(invoke).not.toHaveBeenCalled();
  vi.mocked(invoke).mockResolvedValueOnce({ configured: true, displayName: "Test", baseUrl: "https://example.com" })
    .mockResolvedValueOnce([{ index: 0, reason: "符合配色需求" }]);
  await user.click(screen.getByText("AI 精选"));
  expect(invoke).toHaveBeenCalledTimes(1);
  await user.click(screen.getByLabelText("排除 ColorKit"));
  await user.click(screen.getByText("确认发送"));
  const call = vi.mocked(invoke).mock.calls[1];
  expect(call[0]).toBe("seek_bookmarks");
  expect(JSON.stringify(call[1])).not.toMatch(/ColorKit|private|secret/);
  await user.click(await screen.findByText("符合配色需求"));
  expect(open).toHaveBeenCalledWith(items[1]);
});

it("本地无结果时只发送问题，用 AI 提供的词在本地查找", async () => {
  vi.mocked(invoke).mockClear().mockResolvedValueOnce({ configured: true, displayName: "Test", baseUrl: "https://example.com" })
    .mockResolvedValueOnce(["ColorKit"]);
  const user = userEvent.setup();
  render(<BookmarkFinder items={items} initial="调色工具" folders={new Map()} onOpen={vi.fn()} />);
  await user.click(screen.getByText("找书签"));
  await user.click(screen.getByText("AI 换词查找"));
  await user.click(await screen.findByText("确认发送"));
  expect(invoke).toHaveBeenLastCalledWith("bookmark_keywords", {
    questions: ["调色工具"], serviceName: "Test", endpoint: "https://example.com",
  });
  expect(await screen.findByText("ColorKit")).toBeVisible();
});

it("口语问句只保留配色候选，不因文件夹中的「有关」或简介中的「找到」误匹配", () => {
  const examples = [
    ["ColorKit 配色", "思维导图", "Color palette from image"],
    ["ColorSpace", "思维导图", "Color palettes generator"],
    ["IEEE Robotics", "我的论文有关官网", "论文投稿"],
    ["腾讯云", "配置有关工具", "存储桶列表"],
    ["DigVPS", "IP 查询", "帮您快速找到适合的服务器"],
    ["Couleur", "设计", "生成配色方案"],
  ].map(([title, folderName, description]) => ({ ...items[0], id: title, title, folderName, description }));
  const result = shortlist(examples, new Map(), ["你能帮我找到我之前配色有关的书签么"]);
  expect(result.map((entry) => entry.id)).toEqual(["ColorKit 配色", "ColorSpace", "Couleur"]);
});

it("补充图片线索时收窄已有配色结果", () => {
  const examples = ["Color palette from image", "Image compressor", "Palette"].map((title) => ({ ...items[0], title, id: title }));
  expect(shortlist(examples, new Map(), ["配色", "从图片提取"]).map((r) => r.id)).toEqual(["Color palette from image"]);
});

it("短英文词不匹配单词内部，也不把问句本身当成检索词", () => {
  const examples = ["Mail", "AI Studio", "找到我的书签"].map((title) => ({ ...items[0], title, id: title }));
  expect(shortlist(examples, new Map(), ["AI"]).map((r) => r.id)).toEqual(["AI Studio"]);
  expect(shortlist(examples, new Map(), ["你能帮我找到之前的书签么"])).toHaveLength(0);
});

it("配色工具不匹配通用工具文件夹，仍能单独按工具查找", () => {
  const examples = [...items, { ...items[0], title: "控制台", id: "console", folderName: "有用工具录 / 配置有关工具" }];
  expect(shortlist(examples, new Map(), ["帮我找个配色工具"]).map((r) => r.id)).toEqual(["ColorKit", "Palette"]);
  expect(shortlist(examples, new Map(), ["工具"]).map((r) => r.id)).toEqual(["console"]);
});

it("服务器作为完整词匹配，不拆成通用的服务", () => {
  const examples = ["VPS", "邮件服务"].map((title) => ({ ...items[0], title, id: title }));
  expect(shortlist(examples, new Map(), ["之前比较服务器价格的网站"]).map((r) => r.id)).toEqual(["VPS"]);
});

const config = { configured: true, displayName: "Test", baseUrl: "https://example.com", model: "one" };

it("先展示第一条推荐，完整返回后复用相同请求，修改候选或模型后重新确认", async () => {
  const user = userEvent.setup();
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => { finish = resolve; });
  vi.mocked(invoke).mockResolvedValueOnce(config).mockImplementationOnce((_, args) => {
    const { updates } = args as { updates: { onmessage: (value: unknown) => void } };
    updates.onmessage({ index: 1, reason: "首条推荐" });
    return pending;
  });
  render(<BookmarkFinder items={items} initial="配色" folders={new Map()} onOpen={vi.fn()} />);
  const click = async (label: string) => user.click(await screen.findByRole("button", { name: label }));
  await click("找书签");
  await click("AI 精选");
  await click("确认发送");
  expect(await screen.findByText("首条推荐")).toBeVisible();
  expect(screen.getByRole("button", { name: "精选中…" })).toBeDisabled();
  finish([{ index: 1, reason: "完整推荐" }]);
  await screen.findByText("完整推荐");
  await click("全部候选");
  vi.mocked(invoke).mockResolvedValueOnce(config);
  await click("AI 精选");
  expect(await screen.findByText("完整推荐")).toBeVisible();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "seek_bookmarks")).toHaveLength(1);
  await click("全部候选");
  vi.mocked(invoke).mockResolvedValueOnce({ ...config, model: "two" });
  await click("AI 精选");
  expect(await screen.findByText("确认发送")).toBeVisible();
  await click("取消");
  await click("排除 Palette");
  vi.mocked(invoke).mockResolvedValueOnce(config);
  await click("AI 精选");
  expect(await screen.findByText("确认发送")).toBeVisible();
});

it("请求失败后不缓存，换词成功后用相同问题可以重新搜索本地库", async () => {
  const user = userEvent.setup();
  vi.mocked(invoke).mockResolvedValueOnce(config).mockRejectedValueOnce("超时")
    .mockResolvedValueOnce(config).mockResolvedValueOnce(["ColorKit"]).mockResolvedValueOnce(config);
  render(<BookmarkFinder items={items} initial="调色工具" folders={new Map()} onOpen={vi.fn()} />);
  const click = async (label: string) => user.click(await screen.findByText(label));
  await click("找书签");
  await click("AI 换词查找");
  await click("确认发送");
  await screen.findByText("超时");
  await click("AI 换词查找");
  await click("确认发送");
  await screen.findByText("ColorKit");
  await click("重新开始");
  await user.type(screen.getByLabelText("描述书签用途"), "调色工具");
  await click("找书签");
  await click("AI 换词查找");
  expect(await screen.findByText("ColorKit")).toBeVisible();
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "bookmark_keywords")).toHaveLength(2);
});
