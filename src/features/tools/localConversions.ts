import { unwrapPdfText } from "../translation/translationText";

export function cleanText(source: string, unwrap: boolean, spaces: boolean) {
  const text = unwrap ? unwrapPdfText(source) : source;
  return spaces ? text.replace(/^[ \t\u3000]+|[ \t\u3000]+$/gm, "").replace(/[ \t\u3000]+/g, " ") : text;
}

export function formatJson(source: string, indent: number) {
  if (!source.trim()) return { value: "", message: "" };
  try {
    // Parse for validation only. Reserializing would round large numbers and discard duplicate keys.
    JSON.parse(source);
  } catch (error) {
    const position = error instanceof SyntaxError && error.message.match(/position (\d+)/);
    if (!position) return { value: "", message: "JSON 语法有误，请检查引号、逗号与括号" };
    const lines = source.slice(0, Number(position[1])).split(/\r\n?|\n/);
    return { value: "", message: `JSON 语法有误，位于第 ${lines.length} 行第 ${lines[lines.length - 1].length + 1} 列附近` };
  }

  const compact = source.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (token) => token[0] === '"' ? token : "");
  if (!indent) return { value: compact, message: "" };
  let depth = 0;
  const newline = () => "\n" + " ".repeat(Math.min(depth * indent, 200));
  const value = compact.replace(/"(?:[^"\\]|\\.)*"|\{\}|\[\]|[{}\[\],:]/g, (token) => {
    if (token === ":") return ": ";
    if (token === ",") return token + newline();
    if (token === "{" || token === "[") { depth++; return token + newline(); }
    if (token === "}" || token === "]") { depth--; return newline() + token; }
    return token;
  });
  return { value, message: "" };
}

export function hexFromRgb(text: string) {
  const raw = text.trim().replace(/^rgb\((.*)\)$/i, "$1").trim();
  const values = raw.split(/\s*,\s*|\s+/);
  if (values.length !== 3 || values.some((v) => !/^\d{1,3}$/.test(v) || Number(v) > 255)) return null;
  return "#" + values.map((v) => Number(v).toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function rgbFromHex(text: string) {
  let hex = text.trim().replace(/^#/, "");
  if (hex.length === 3) hex = hex.replace(/./g, "$&$&");
  if (!/^[\da-f]{6}$/i.test(hex)) return null;
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ");
}

export type TimestampUnit = "auto" | "seconds" | "milliseconds";

export function detectTimestampUnit(value: string) {
  return /^-?\d{12,}$/.test(value.trim()) ? "milliseconds" : "seconds";
}

export function dateFromTimestamp(value: string, unit: TimestampUnit): Date | null {
  const text = value.trim();
  if (!/^-?\d+(?:\.\d{1,3})?$/.test(text)) return null;
  const millis = (unit === "auto" ? detectTimestampUnit(text) : unit) === "milliseconds";
  if (millis && text.includes(".")) return null;
  const date = new Date(millis ? Number(text) : Math.round(Number(text) * 1000));
  return date.getFullYear() >= 1 && date.getFullYear() <= 9999 ? date : null;
}

export function localDateTime(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, -1);
}
