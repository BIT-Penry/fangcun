import { invoke } from "@tauri-apps/api/core";
import { appCacheDir } from "@tauri-apps/api/path";
import { mkdir, readDir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import type { Bookmark } from "./types";

export function isInlineIcon(src: string) {
  return /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|(?:x-icon|vnd\.microsoft\.icon);base64,AAABAA)[A-Za-z0-9+/]*={0,2}$/.test(src);
}

export function iconHost(url?: string): string {
  if (!url) return "";
  try {
    const { hostname, protocol, port, username, password } = new URL(url);
    if (!/^https?:$/.test(protocol) || port || username || password || !hostname.includes(".") ||
        !/^[a-z0-9.-]+$/.test(hostname) || /(?:^\d+\.\d+\.\d+\.\d+$|\.(?:local|localhost|internal|lan|home\.arpa|onion)$)/.test(hostname)) return "";
    return hostname;
  } catch {
    return "";
  }
}

// Keep the derived thumbnails outside the user's database, HTML exports and backups.
async function filename(host: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(host));
  return "site-icon-" + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("") + ".txt";
}

async function openCache() {
  const dir = await appCacheDir();
  await mkdir(dir, { recursive: true });
  const files = new Set((await readDir(dir)).filter(f => f.isFile && f.name.startsWith("site-icon-")).map(f => f.name));
  return { dir: dir.endsWith("/") || dir.endsWith("\\") ? dir : dir + "/", files };
}

let cache: ReturnType<typeof openCache> | undefined;
function disk() {
  cache ??= openCache().catch(error => { cache = undefined; throw error; });
  return cache;
}

const icons = new Map<string, string>();
const reads = new Map<string, Promise<void>>();
const downloads = new Map<string, Promise<boolean>>();
const listeners = new Map<string, Set<() => void>>();

function publish(host: string, value: string) {
  icons.set(host, value);
  listeners.get(host)?.forEach(fn => fn());
}

export function cachedIcon(host: string) {
  return icons.get(host) || "";
}

async function readLocal(host: string) {
  if (icons.has(host)) return;
  if (!reads.has(host)) {
    const read = (async () => {
      const { dir, files } = await disk();
      if (files.size) {
        const name = await filename(host);
        if (files.has(name)) {
          const data = await readTextFile(dir + name);
          if (data.length <= 32768 && isInlineIcon(data)) {
            publish(host, data);
            return;
          }
        }
      }
      icons.set(host, "");
    })().finally(() => reads.delete(host));
    reads.set(host, read);
  }
  await reads.get(host);
}

export function subscribeIcon(host: string, listener: () => void) {
  if (!host || !("__TAURI_INTERNALS__" in window)) return () => {};
  const group = listeners.get(host) ?? new Set();
  listeners.set(host, group);
  group.add(listener);
  void readLocal(host).catch(() => {
    // A missing or unreadable file must not cause a network request while browsing.
    icons.set(host, "");
  });
  return () => {
    group.delete(listener);
    if (!group.size) listeners.delete(host);
  };
}

export function invalidateIcon(host: string, src: string) {
  if (host && cachedIcon(host) === src) publish(host, "");
}

async function thumbnail(bytes: ArrayBuffer) {
  // Only raster formats accepted by the native command. Decode once and persist a small static PNG.
  const binary = new Uint8Array(bytes);
  const type = binary[0] === 0 ? "x-icon" : binary[0] === 255 ? "jpeg" :
    binary[0] === 71 ? "gif" : binary[0] === 82 ? "webp" : "png";
  const image = new Image();
  image.src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type: "image/" + type }));
  });
  await image.decode();
  const scale = Math.min(1, 48 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法生成网站图标");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

// Both a new bookmark and an active batch can request the same site.
async function ensureIcon(host: string, stopped = () => false): Promise<boolean> {
  if (!host || !("__TAURI_INTERNALS__" in window)) return false;
  try {
    await readLocal(host);
  } catch {
    icons.set(host, "");
  }
  if (cachedIcon(host)) return true;
  if (stopped()) return false;
  let pending = downloads.get(host);
  if (!pending) {
    pending = (async () => {
      const bytes = await invoke<ArrayBuffer>("fetch_bookmark_icon", { host });
      const png = await thumbnail(bytes);
      const { dir, files } = await disk();
      const name = await filename(host);
      await writeTextFile(dir + name, png);
      files.add(name);
      publish(host, png);
      return true;
    })().catch(() => false).finally(() => downloads.delete(host));
    downloads.set(host, pending);
  }
  return pending;
}

export function cacheNewBookmarkIcon(input: { url: string; faviconUrl: string }) {
  if (!isInlineIcon(input.faviconUrl)) return ensureIcon(iconHost(input.url));
  return Promise.resolve(true);
}

type Progress = { bookmarkCount: number; total: number; done: number; failed: number; running: boolean; stopped: boolean };
let progress: Progress | null = null;
const updates = new Set<() => void>();
function report(next: Progress | null) {
  progress = next;
  updates.forEach(update => update());
}

export const iconBatch = {
  snapshot: () => progress,
  subscribe(update: () => void) {
    updates.add(update);
    return () => { updates.delete(update); };
  },
  stop() {
    if (progress?.running) report({ ...progress, stopped: true });
  },
  dismiss() {
    if (!progress?.running) report(null);
  },
  async start(items: Pick<Bookmark, "url" | "faviconUrl">[]) {
    if (progress?.running) return;
    const sites = new Set<string>();
    for (const item of items) {
      const host = iconHost(item.url);
      if (host && !cachedIcon(host) && !isInlineIcon(item.faviconUrl ?? "")) sites.add(host);
    }
    const queue = sites.values();
    const total = sites.size;
    let done = 0, failed = 0;
    const stopped = () => !!progress?.stopped;
    const bookmarkCount = items.length;
    const update = (running: boolean) => report({ bookmarkCount, total, done, failed, running, stopped: stopped() });
    report({ bookmarkCount, total, done, failed, running: true, stopped: false });
    async function worker() {
      while (!stopped()) {
        const entry = queue.next();
        if (entry.done) break;
        const ok = await ensureIcon(entry.value, stopped);
        if (ok || !stopped()) {
          done++;
          if (!ok) failed++;
          update(true);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(total, 4) }, worker));
    update(false);
  },
};
