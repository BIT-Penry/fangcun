// Local macOS sandbox exercise only. No installer, upload, account or distribution identity.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { constants, copyFileSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const configPath = "src-tauri/tauri.mas-preflight.conf.json";
const config = JSON.parse(readFileSync(path.join(root, configPath), "utf8"));
const target = path.join(root, "output/mas-preflight/target");
const app = path.join(target, "release/bundle/macos/方寸商店预检.app");
const entitlements = "src-tauri/mas/Entitlements.plist";
const required = {
  "com.apple.security.app-sandbox": true,
  "com.apple.security.network.client": true,
  "com.apple.security.files.user-selected.read-write": true,
};
const action = process.argv[2];
const env = { ...process.env, VITE_FANGCUN_CHANNEL: "mas", CARGO_NET_OFFLINE: "true" };
for (const key of Object.keys(env)) {
  if (/^(APPLE_|TAURI_SIGNING_|TAURI_CONFIG$)/.test(key)) delete env[key];
}
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, env, stdio: "inherit" });
const read = (cmd, args, input) =>
  execFileSync(cmd, args, { cwd: root, env, input, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const plist = (file, input) => JSON.parse(read("plutil", ["-convert", "json", "-o", "-", file], input));
const cargoArgs = ["--locked", "--manifest-path", "src-tauri/Cargo.toml", "--offline",
  "--no-default-features", "--features", "mas-preflight"];

function inspectDependencies() {
  const tree = read("cargo", ["tree", ...cargoArgs, "--edges", "normal", "--prefix", "none"]);
  assert.doesNotMatch(tree, /^(tauri-plugin-updater|tauri-plugin-global-shortcut|global-hotkey|minisign-verify) v/m);
}

function inspectFrontend() {
  const assets = path.join(root, "output/mas-preflight/web/assets");
  const scripts = readdirSync(assets).filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(path.join(assets, file), "utf8")).join("\n");
  for (const marker of ["Mac App Store", "open_translation_popup", "get_translation_selection"]) {
    assert(scripts.includes(marker), "Missing preflight UI or manual translation: " + marker);
  }
  for (const marker of ["check_release", "download_release", "install_release", "cancel_release",
    "request_translation_accessibility", "set_translation_shortcut", "selection_bar_action"]) {
    assert(!scripts.includes(marker), "Unexpected standalone IPC in preflight UI: " + marker);
  }
}

// The preview inventory also includes build tools and standalone dependencies.
// Compare it against the packages actually resolved with the preflight features.
function notices(install) {
  const host = read("rustc", ["-vV"]).match(/^host: ((?:aarch64|x86_64)-apple-darwin)$/m)?.[1];
  assert(host && (!env.CARGO_BUILD_TARGET || env.CARGO_BUILD_TARGET === host), "Use the host macOS target");
  if (install) run(process.execPath, ["scripts/release-notices.mjs", host, "--preview"]);
  const inventory = path.join(root, "output/goal/notices", host);
  const report = JSON.parse(readFileSync(path.join(inventory, "notice-review.json"), "utf8"));
  assert.equal(report.target, host);
  assert.deepEqual(report.missingLicenseFiles, []);
  const source = path.join(inventory, "THIRD_PARTY_NOTICES.txt");
  const text = readFileSync(source, "utf8");
  assert.match(text, /^assets: @lobehub\/icons-static-svg@/m);
  const available = new Set(text.match(/^cargo: .+$/gm));
  const { packages } = JSON.parse(read("cargo", ["metadata", ...cargoArgs, "--format-version", "1",
    "--filter-platform", host]));
  const requiredCrates = packages.filter((p) => p.source).map((p) => `cargo: ${p.name}@${p.version}`);
  assert.deepEqual(requiredCrates.filter((p) => !available.has(p)), []);
  const resources = path.join(app, "Contents/Resources");
  assert.equal(realpathSync(resources), resources);
  for (const file of [path.join(root, "LICENSE"), source]) {
    const dest = path.join(resources, path.basename(file));
    if (install) copyFileSync(file, dest, constants.COPYFILE_EXCL);
    assert(readFileSync(file).equals(readFileSync(dest)), "License file does not match: " + path.basename(file));
  }
  console.log(`Notices: ${report.packages} entries cover all ${requiredCrates.length} preflight Cargo packages.`);
}

function audit() {
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);
  const signature = spawnSync("codesign", ["-dv", app], { encoding: "utf8" });
  assert.equal(signature.status, 0);
  assert.match(signature.stderr, /^Signature=adhoc$/m);
  assert.deepEqual(plist("-", read("codesign", ["-d", "--entitlements", "-", "--xml", app])), required);
  const info = plist(path.join(app, "Contents/Info.plist"));
  assert.equal(info.CFBundleIdentifier, config.identifier);
  assert.equal(info.CFBundleDevelopmentRegion, "zh_CN");
  assert.deepEqual(info.CFBundleLocalizations, ["zh_CN"]);
  assert.equal(info.LSApplicationCategoryType, "public.app-category.productivity");
  assert.equal(info.LSMinimumSystemVersion, "11.0");
  assert.equal(info.CFBundleExecutable, "fangcun");
  notices(false);
  const binary = path.join(app, "Contents/MacOS/fangcun");
  assert(!read("xattr", ["-r", app]).includes("com.apple.quarantine"), "Bundle contains quarantine metadata");
  const minOS = read("otool", ["-l", binary]).match(/^\s*minos (\S+)/m)?.[1];
  assert.equal(minOS, info.LSMinimumSystemVersion, "Mach-O and Info.plist must agree on minimum system");
  const symbols = read("nm", ["-u", binary]);
  const restricted = symbols.split("\n").filter((s) =>
    /_(AXUIElement\w*|AXIsProcessTrusted\w*|CGEvent(CreateKeyboardEvent|SourceButtonState|SourceKeyState|Post\w*)|RegisterEventHotKey)$/.test(s));
  assert.deepEqual(restricted, [], "Unexpected input or accessibility imports: " + restricted.join(", "));
  const bytes = readFileSync(binary);
  // Objective-C selectors sent via objc_msgSend do not appear as nm -u imports.
  assert(!bytes.includes("_setPreventsActivation:"), "Private AppKit activation selector in preflight app");
  assert(!bytes.includes("ResetNoticePanel"), "Standalone notification panel compiled into preflight app");
  for (const marker of ["reset_popup_action", "reset-notice-", "orderFrontRegardless"]) {
    assert(bytes.includes(marker), "Missing preflight desktop notification marker: " + marker);
  }
  for (const marker of ["com.fangcun.app", "fangcun/releases/latest/download/latest.json", homedir()]) {
    assert(!bytes.includes(marker), "Found a production identifier, updater endpoint or home path");
  }
  console.log("Local preflight artifact checks passed:", app);
}

assert.equal(process.platform, "darwin", "The sandbox preflight requires macOS.");
assert.equal(config.productName, "方寸商店预检");
assert.equal(config.identifier, "com.fangcun.mas-preflight");
assert.equal(config.build.frontendDist, "../output/mas-preflight/web");
assert.equal(config.bundle.macOS.signingIdentity, "-");
assert.equal(config.bundle.macOS.entitlements, "mas/Entitlements.plist");
assert.equal(config.plugins.updater, null);
assert.deepEqual(plist(entitlements), required);
switch (action) {
  case "check":
  case "test":
    env.TAURI_CONFIG = JSON.stringify(config);
    inspectDependencies();
    run("cargo", [action, ...cargoArgs]);
    break;
  case "frontend":
    run("node_modules/.bin/tsc", ["--noEmit"]);
    run("node_modules/.bin/vite", ["build", "--outDir", "output/mas-preflight/web"]);
    inspectFrontend();
    break;
  case "build":
    inspectDependencies();
    env.CARGO_TARGET_DIR = target;
    env.CARGO_ENCODED_RUSTFLAGS = [
      ...(env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") || []),
      `--remap-path-prefix=${homedir()}=/build`,
    ].join("\x1f");
    run("node_modules/.bin/tauri", ["build", "--ci", "--no-sign", "--bundles", "app",
      "--config", configPath, "--features", "mas-preflight", "--", "--no-default-features", "--locked", "--offline"]);
    notices(true);
    run("codesign", ["--force", "--sign", "-", "--timestamp=none", "--options", "runtime",
      "--entitlements", entitlements, app]);
    audit();
    break;
  case "audit":
    inspectDependencies();
    audit();
    break;
  default:
    throw new Error("Usage: node scripts/mas-preflight.mjs check|test|frontend|build|audit");
}
