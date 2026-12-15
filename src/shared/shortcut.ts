import { isWindows } from "./platform";

export function shortcut(key: string) {
  if (isWindows()) return `Ctrl+${key}`;
  return key === "Enter" ? "⌘ ↵" : `⌘${key}`;
}
