import { useState } from "react";
import { Image as Picture } from "lucide-react";

function webAddress(src?: string): URL | undefined {
  if (!src) return;
  try {
    const url = new URL(src);
    if (!url.username && !url.password && ["https:", "http:"].includes(url.protocol)) return url;
  } catch { /* Local and relative paths have no resolvable origin in a preview. */ }
}

// An imported document or a model response must not request external images
// by itself. Consent is per URL and lasts only while this preview is mounted.
export function RemoteImage({ src, alt }: { src?: string; alt?: string }) {
  const [allowed, setAllowed] = useState("");
  const [failed, setFailed] = useState("");
  const url = webAddress(src);
  if (!url) return <span>[图片{alt ? " · " + alt : ""}]</span>;
  if (allowed === url.href) {
    return <img src={url.href} alt={alt || "外部图片"} referrerPolicy="no-referrer"
      onError={() => { setAllowed(""); setFailed(url.href); }} />;
  }
  return <button type="button" className="remote-image" onClick={(event) => {
    // Markdown can wrap the image in a link to a different website.
    event.preventDefault();
    event.stopPropagation();
    setAllowed(url.href);
  }}>
    <Picture size={15} aria-hidden="true" />
    <span>{alt && alt + " · "}{failed === url.href ? "加载失败，重试" : "加载外部图片"}（{url.host}）</span>
  </button>;
}
