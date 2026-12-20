import { TOOLS, type ToolId } from "./toolCatalog";

export const PIN_KEY = "fangcun:tools:pinned";

export function readPins(): ToolId[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
    if (Array.isArray(stored)) {
      return [...new Set(stored.filter((id): id is ToolId => TOOLS.some((tool) => tool.id === id)))];
    }
  } catch { /* Pins are optional when storage is unavailable. */ }
  return [];
}
