import { useId, useState, type ReactNode } from "react";
import { Image as Picture } from "lucide-react";
import "./bookmarkIcon.css";

// Stored icons may come from an older database or an imported backup.
// Only inline raster images with the corresponding file signature render automatically.
function isInlineIcon(src: string) {
  return /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|(?:x-icon|vnd\.microsoft\.icon);base64,AAABAA)[A-Za-z0-9+/]*={0,2}$/.test(src);
}

export function LocalBookmarkIcon({ src, className, alt = "", size, fallback = null }: {
  src: string | null;
  className?: string;
  alt?: string;
  size?: number;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState("");
  if (!src || failed === src || !isInlineIcon(src)) return fallback;
  return <img className={className} src={src} alt={alt} width={size} height={size}
    loading="lazy" decoding="async" onError={() => setFailed(src)} />;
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
