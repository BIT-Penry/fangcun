import { useCallback, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { Image as Picture } from "lucide-react";
import { cachedIcon, iconHost, invalidateIcon, isInlineIcon, subscribeIcon } from "./siteIcons";
import "./bookmarkIcon.css";

export function LocalBookmarkIcon({ src, url, className, alt = "", size, fallback = null }: {
  src: string | null;
  url?: string;
  className?: string;
  alt?: string;
  size?: number;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState("");
  const inline = src && failed !== src && isInlineIcon(src);
  const host = inline ? "" : iconHost(url);
  const subscribe = useCallback((listener: () => void) => subscribeIcon(host, listener), [host]);
  const cached = useSyncExternalStore(subscribe, () => cachedIcon(host));
  const image = inline ? src : cached;
  if (!image) return fallback;
  return <img className={className} src={image} alt={alt} width={size} height={size}
    loading="lazy" decoding="async" onError={() => inline ? setFailed(image) : invalidateIcon(host, image)} />;
}

export function BookmarkIconPreview({ src }: { src: string | null }) {
  if (!src) return null;
  if (src.startsWith("data:")) return <LocalBookmarkIcon src={src} alt="网站图标" size={20}
    fallback={<small role="status">本地图标无法显示</small>} />;
  let url: URL;
  try { url = new URL(src); } catch { return null; }
  if (url.username || url.password || !["https:", "http:"].includes(url.protocol)) return null;
  return <RemoteIconPreview key={url.href} url={url} />;
}

// Keep consent inside this editor and reset it when the source changes.
function RemoteIconPreview({ url }: { url: URL }) {
  const hint = useId();
  const [state, setState] = useState<"idle" | "loading" | "loaded" | "failed">("idle");
  const visible = state === "loading" || state === "loaded";
  return <div className="bookmark-icon-preview">
    <button type="button" aria-describedby={hint} className="metadata-button"
      onClick={() => setState(visible ? "idle" : "loading")}>
      {visible ? <img src={url.href} alt="网站图标" referrerPolicy="no-referrer" width={18} height={18}
        onLoad={() => setState("loaded")} onError={() => setState("failed")} /> : <Picture size={14} aria-hidden="true" />}
      {visible ? state === "loading" ? "取消加载" : "收起图标" : state === "failed" ? "重试加载" : "加载网站图标"}
    </button>
    <small id={hint} role="status">{state === "failed" ? "加载失败" : "仅本次访问"} · <bdi>{url.origin}</bdi></small>
  </div>;
}
