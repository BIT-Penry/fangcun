import { confirmAction } from "../shared/confirmAction";
import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { emitTo } from "@tauri-apps/api/event";

const marker = '[data-unsaved="true"]';
const hasDraft = () => Boolean(document.querySelector(marker));

export function useDraftGuard(warn: (message: string) => void) {
  useLayoutEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let last: boolean | undefined;
    let queued = Promise.resolve();
    const sync = () => {
      const dirty = hasDraft();
      if (dirty === last) return;
      last = dirty;
      queued = queued.then(() => emitTo({ kind: "App" }, "fangcun:draft-active", dirty)).catch(() => {
        warn("无法启用关闭保护，请先保存内容再退出方寸");
      });
    };
    const observer = new MutationObserver(records => {
      // Editing normally changes only text. Rescan when the marker changes or its element is removed.
      if (records.some(record => record.type === "attributes" || last ||
        Array.from(record.addedNodes).some(node => node instanceof Element &&
          (node.matches(marker) || node.querySelector(marker))))) sync();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-unsaved"] });
    sync();
    return () => observer.disconnect();
  }, [warn]);
}

// Mount inside BrowserRouter before its history subscription. Chromium can deliver
// window popstate listeners in registration order, even for a capture listener.
// Keep the listener installed across route changes and update its snapshot in place.
export function DraftHistoryGuard() {
  const location = useLocation();
  const current = useRef({ url: window.location.href, state: window.history.state });
  useLayoutEffect(() => {
    current.current = { url: window.location.href, state: window.history.state };
  }, [location.key]);

  useLayoutEffect(() => {
    let restoring = false;
    let pending = 0;
    let approved: PopStateEvent | undefined;
    const guard = async (event: PopStateEvent) => {
      if (event === approved) return;
      const request = ++pending;
      const previous = current.current;
      if (restoring && window.location.href === previous.url) {
        restoring = false;
        event.stopImmediatePropagation();
        return;
      }
      if (!hasDraft() || window.location.href === previous.url) return;
      event.stopImmediatePropagation();
      const leave = await confirmAction("当前内容尚未保存，确定放弃更改并离开？");
      if (request !== pending || current.current !== previous) return;
      if (leave) {
        // React Router has not seen the original event. Notify it once without moving twice.
        approved = new PopStateEvent("popstate", { state: event.state });
        window.dispatchEvent(approved);
        return;
      }
      const delta = previous.state?.idx - event.state?.idx;
      if (Number.isInteger(delta) && delta !== 0) {
        restoring = true;
        window.history.go(delta);
      } else {
        window.history.pushState(previous.state, "", previous.url);
      }
    };
    window.addEventListener("popstate", guard, true);
    return () => {
      pending++;
      window.removeEventListener("popstate", guard, true);
    };
  }, []);
  return null;
}
