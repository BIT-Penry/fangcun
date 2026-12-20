import { confirm } from "@tauri-apps/plugin-dialog";

// tauri-plugin-dialog injects an asynchronous window.confirm despite the DOM type.
// A second click while the native sheet is opening must never authorize another action.
let asking = false;

export async function confirmAction(message: string): Promise<boolean> {
  if (asking) return false;
  asking = true;
  try {
    // Use the plugin's supported message command. The injected confirm shim in 2.7.2
    // instead calls a command that is no longer registered by the native plugin.
    const answer = "__TAURI_INTERNALS__" in window
      ? await confirm(message, { title: "方寸", kind: "warning", okLabel: "确认", cancelLabel: "取消" })
      : await window.confirm(message);
    return answer === true;
  } catch {
    window.alert("无法显示确认窗口，操作已取消。请稍后重试。");
    return false;
  } finally {
    asking = false;
  }
}
