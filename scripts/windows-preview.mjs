import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

// Only inspect a fresh hosted runner, never a developer's personal workspace.
if (process.platform !== "win32" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
  throw new Error("Windows preview requires a GitHub-hosted Windows runner");
}
const output = "output/playwright/windows";
mkdirSync(output, { recursive: true });
const app = spawn("src-tauri/target/release/fangcun.exe", [], {
  stdio: "inherit",
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: path.join(process.env.RUNNER_TEMP, "fangcun-webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222",
  },
});

let browser;
let page;
try {
  // The WebView2 endpoint and its first page become available asynchronously.
  for (let attempt = 0; attempt < 60 && !page; attempt++) {
    if (app.exitCode !== null) throw new Error(`Fangcun exited early (${app.exitCode})`);
    await delay(500);
    browser ??= await chromium.connectOverCDP("http://127.0.0.1:9222", { timeout: 2000 })
      .catch(() => null);
    page = browser?.contexts()[0]?.pages().find(p => /^https?:\/\/tauri\.localhost\//.test(p.url()));
  }
  if (!page) throw new Error("Fangcun WebView2 did not load");
  const capture = name => page.screenshot({ path: `${output}/${name}.png`, animations: "disabled" });
  const skipGuide = () => page.getByRole("button", { name: "跳过", exact: true }).click();
  const navigate = name => page.getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name, exact: true }).click();

  await skipGuide();
  await page.getByRole("heading", { name: "添加资料" }).waitFor();
  await capture("01-home");
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "搜索方寸" }).fill("颜色");
  await page.getByRole("button", { name: /颜色工具/ }).first().waitFor();
  if (await page.getByRole("alert").isVisible()) throw new Error("Search reported an error");
  await capture("02-search");
  await page.keyboard.press("Escape");
  await navigate("书签");
  await page.getByRole("heading", { name: "这里还没有书签" }).waitFor();
  await capture("03-bookmarks");
  await navigate("工具箱");
  await skipGuide();
  await page.getByRole("heading", { name: "工具箱", exact: true }).waitFor();
  await capture("04-tools");
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: `${output}/failure.png` });
  throw error;
} finally {
  app.kill();
  await browser?.close();
}
