import type { ColorScheme } from "../../shared/aiService";
import { rgbFromHex } from "./localConversions";

export const PRESETS = [
  { name: "朱砂", colors: ["#B34527", "#295D89", "#468779", "#887096", "#986900", "#414F5C", "#AA5277", "#438FAB"] },
  { name: "青绿", colors: ["#007268", "#C3682C", "#5265AA", "#9D4573", "#6E8035", "#75518B", "#216B94", "#855F4E"] },
  { name: "水墨", colors: ["#181818", "#777777", "#4D4D4D", "#959595", "#303030", "#616161", "#898989", "#414141"] },
];

export const FORMATS = ["Matplotlib", "LaTeX", "HEX", "RGB"] as const;
export type Format = typeof FORMATS[number];
export const seriesName = (i: number) => i ? "Baseline " + String.fromCharCode(64 + i) : "Ours";

export function exportColors(colors: string[], format: Format) {
  switch (format) {
    case "Matplotlib": return "colors = [" + colors.map(c => "'" + c + "'").join(", ") + "]";
    case "LaTeX": return colors.map((c, i) =>
      "\\definecolor{" + seriesName(i).replace(" ", "") + "}{HTML}{" + c.slice(1) + "}").join("\n");
    case "RGB": return colors.map(c => "rgb(" + rgbFromHex(c) + ")").join("\n");
    case "HEX": return colors.join(", ");
  }
}

function channels(color: string) {
  return rgbFromHex(color)!.split(", ").map(Number);
}

export function contrastOnWhite(color: string) {
  const [r, g, b] = channels(color).map(v => v / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b);
}

function distance(a: number[], b: number[]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Keep edited colors in place. Fill missing series with well-separated colors from the selected family.
export function completePalette(base: string[], count: number, family: number, variation = 0) {
  const result = base.slice(0, count);
  const pool = [...PRESETS[family].colors];
  if (family === 2) pool.push("#222222", "#555555", "#808080", "#707070", "#393939");
  else pool.push(...PRESETS[1 - family].colors, "#BC5547", "#536689", "#715847", "#4C784F");
  const offset = (variation * 3) % pool.length;
  const choices = [...pool.slice(offset), ...pool.slice(0, offset)];
  while (result.length < count) {
    const available = choices.filter(c => !result.includes(c));
    const distinct = available.find(c => result.every(r => distance(channels(c), channels(r)) > (family === 2 ? 22 : 69)));
    result.push(distinct ?? available[0]);
  }
  return result;
}

export function imagePalette(pixels: Uint8ClampedArray, count: number) {
  const bins = new Map<number, number[]>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 160) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bucket = bins.get(key) ?? [0, 0, 0, 0];
    bucket[0] += r; bucket[1] += g; bucket[2] += b; bucket[3]++;
    bins.set(key, bucket);
  }
  const ordered = [...bins.values()].sort((a, b) => b[3] - a[3]);
  const result: number[][] = [];
  for (const [r, g, b, size] of ordered) {
    const color = [r, g, b].map(v => Math.round(v / size));
    if (result.every(prev => distance(prev, color) > 50)) result.push(color);
    if (result.length === count) break;
  }
  return result.map(color => "#" + color.map(n => n.toString(16).padStart(2, "0")).join("").toUpperCase());
}

export const PALETTE_KEY = "fangcun:color:palettes:v1";

export function readPalettes(): ColorScheme[] {
  const saved: unknown = JSON.parse(localStorage.getItem(PALETTE_KEY) ?? "[]");
  if (!Array.isArray(saved) || !saved.every(item =>
    typeof item?.name === "string" && item.name.trim() && item.name.length <= 32 &&
    Array.isArray(item.colors) && item.colors.length >= 2 && item.colors.length <= 8 &&
    item.colors.every((c: unknown) => typeof c === "string" && /^#[0-9A-F]{6}$/.test(c))
  )) throw new Error("无法读取色板");
  return saved;
}
