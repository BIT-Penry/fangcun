export function shortcut(key: string) {
  return navigator.platform.startsWith("Win") ? `Ctrl+${key}` : `⌘${key}`;
}
