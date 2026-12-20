import { confirmAction } from "../shared/confirmAction";
import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { emitTo } from "@tauri-apps/api/event";

const marker = '[data-unsaved="true"], [data-save-pending="true"]';
export const hasDraft = () => Boolean(document.querySelector(marker));

// The service form stays mounted in Settings when only the tab changes.
export function keepsSettingsDraft(from: string, to: string) {
  return from === "/settings" && /^\/settings(?:#|$)/.test(to)
    && !document.querySelector('[data-save-pending="true"]');
}

let autoSave: (() => Promise<boolean>) | undefined;
let navigating = false;

export function registerDraftSave(save: () => Promise<boolean>) {
  autoSave = save;
  return () => { if (autoSave === save) autoSave = undefined; };
}

export async function allowDraftNavigation() {
  if (navigating || document.querySelector('[data-save-pending="true"]')) return false;
  if (!hasDraft()) return true;
  navigating = true;
  let changed = false;
  const edited = () => { changed = true; };
  document.addEventListener("input", edited, true);
  try {
    const ready = autoSave ? await autoSave() : await confirmAction("当前内容尚未保存，确定放弃更改并离开？");
    return ready && !changed && !document.querySelector('[data-save-pending="true"]');
  } catch {
    window.alert("未能保存当前内容，请继续编辑或重试保存。");
    return false;
  } finally {
    document.removeEventListener("input", edited, true);
    navigating = false;
  }
}

type Close = () => Promise<void>;
let popupClose: ((close: Close) => Promise<void>) | undefined;

export function closeConfirmedPopup(close: Close) {
  return popupClose ? popupClose(close) : close();
}

export function useDraftGuard(warn: (message: string) => void, source: "main" | "translation" = "main") {
  useLayoutEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const event = source === "translation" ? "fangcun:translation-draft-active" : "fangcun:draft-active";
    let last: boolean | "saving" | undefined;
    let queued = Promise.resolve();
    let closing = false;
    const sync = () => {
      if (closing) return;
      const dirty = document.querySelector('[data-unsaved="true"][data-autosave="true"], [data-save-pending="true"]') ? "saving" : hasDraft();
      if (dirty === last) return;
      last = dirty;
      queued = queued.then(() => emitTo({ kind: "App" }, event, dirty)).catch(() => {
        last = undefined;
        warn("无法启用关闭保护，请先保存内容再退出方寸");
      });
    };
    // Only the in-page popup confirmation can release its own native guard.
    // The OS close button and app-wide quit still use the native confirmation.
    if (source === "translation") popupClose = async (close) => {
      if (closing) return;
      closing = true;
      try {
        await queued;
        if (document.querySelector('[data-save-pending="true"]')) throw new Error("请等保存完成后再关闭浮窗");
        await emitTo({ kind: "App" }, event, false);
        await close();
      } catch (error) {
        closing = false;
        last = undefined;
        sync();
        await queued;
        throw error;
      }
    };
    const observer = new MutationObserver(records => {
      // Editing normally changes only text. Rescan when the marker changes or its element is removed.
      if (records.some(record => record.type === "attributes" || last ||
        Array.from(record.addedNodes).some(node => node instanceof Element &&
          (node.matches(marker) || node.querySelector(marker))))) sync();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-unsaved", "data-autosave", "data-save-pending"] });
    sync();
    return () => {
      observer.disconnect();
      if (source === "translation") popupClose = undefined;
    };
  }, [warn, source]);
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
      if (keepsSettingsDraft(new URL(previous.url).pathname, window.location.pathname + window.location.hash)) return;
      event.stopImmediatePropagation();
      const leave = await allowDraftNavigation();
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
