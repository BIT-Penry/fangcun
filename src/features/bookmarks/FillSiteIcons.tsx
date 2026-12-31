import { ImagePlus, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { iconBatch } from "./siteIcons";
import type { Bookmark } from "./types";

function useProgress() {
  return useSyncExternalStore(iconBatch.subscribe, iconBatch.snapshot);
}

export function FillSiteIcons({ items }: { items: Bookmark[] }) {
  const progress = useProgress();
  return <button type="button" className="button-secondary fill-site-icons"
    title="联网获取当前列表缺失的图标，同一网站只获取一次，保存在本机"
    disabled={!items.length || progress?.running} onClick={() => void iconBatch.start(items)}>
    <ImagePlus size={16} aria-hidden="true" />补全图标
  </button>;
}

export function SiteIconProgress() {
  const state = useProgress();
  if (!state) return null;
  const { running, total, done, stopped, failed } = state;
  return <div className="site-icon-progress">
    {running && <progress aria-label="网站图标补全进度" value={done} max={total || 1} />}
    <span role="status">
      {running ? stopped ? "正在停止…" : `正在获取网站图标 ${done} / ${total}`
        : total === 0 ? "当前列表没有可补全的网站图标"
        : `${stopped ? "已停止，" : ""}已缓存 ${done - failed} 个网站的图标`}
      {!running && failed > 0 && `，${failed} 个未获取，仍显示首字母。可稍后再点「补全图标」重试。`}
    </span>
    {running
      ? <button type="button" disabled={stopped} onClick={iconBatch.stop}>停止</button>
      : <button type="button" aria-label="关闭图标补全提示" onClick={iconBatch.dismiss}><X size={15} /></button>}
  </div>;
}
