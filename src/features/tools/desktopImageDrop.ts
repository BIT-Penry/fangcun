import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { readFile, stat } from "@tauri-apps/plugin-fs";

export async function readDroppedImage(path: string, validate: (file: Pick<File, "type" | "size">) => void) {
  const name = path.split(/[\\/]/).pop() ?? "";
  const extension = name.split(".").pop()?.toLowerCase();
  const type = "image/" + (extension === "jpg" ? "jpeg" : extension);
  validate({ type, size: (await stat(path)).size });
  return new File([new Uint8Array(await readFile(path))], name, { type });
}

// Tauri intercepts Finder drops before WebKit receives the DOM event.
export function useDesktopImageDrop(select: (path: string) => void, setDragging: (value: boolean) => void, activePage = true) {
  useEffect(() => {
    if (!activePage || !isTauri()) return;
    let active = true;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!active || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      setDragging(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop" && payload.paths[0]) select(payload.paths[0]);
    }).catch(() => undefined);
    return () => {
      active = false;
      void listener.then(off => off?.());
    };
  }, [select, setDragging, activePage]);
}
