// Only a small, re-encoded PNG is stored locally. Never fetch remote icons.
export async function providerLogo(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
    throw new Error("请选择 2 MB 以内的 PNG、JPEG 或 WebP 图片");
  }
  const image = new Image();
  try {
    image.src = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const scale = 96 / Math.max(image.naturalWidth, image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.drawImage(image, (96 - w) / 2, (96 - h) / 2, w, h);
    return canvas.toDataURL("image/png");
  } catch {
    throw new Error("无法读取图标，请换一张图片");
  }
}

const key = (id: string) => "fangcun:provider-logo:" + id;

export function readLogo(id: string) {
  try {
    const src = localStorage.getItem(key(id));
    return src?.startsWith("data:image/png;base64,") ? src : "";
  } catch { return ""; }
}

export function storeLogo(id: string, src: string) {
  try {
    if (src) localStorage.setItem(key(id), src);
    else localStorage.removeItem(key(id));
    return true;
  } catch { return false; }
}

export const iconColors = [
  { name: "朱砂", background: "#F6DFD5", color: "#943E24" },
  { name: "琥珀", background: "#FAEBCB", color: "#815314" },
  { name: "松青", background: "#D6ECE4", color: "#185D50" },
  { name: "靛蓝", background: "#DFE9F9", color: "#30558C" },
  { name: "藤紫", background: "#ECE3F7", color: "#62428A" },
  { name: "墨灰", background: "#E4E6E8", color: "#424B54" },
];

const colorKey = (id: string) => "fangcun:provider-color:" + id;

export function readIconColor(id?: string | null) {
  if (id) {
    try {
      const name = localStorage.getItem(colorKey(id));
      return iconColors.find((item) => item.name === name) ?? iconColors[0];
    } catch { /* Storage may be unavailable. */ }
  }
  return iconColors[0];
}

export function storeIconColor(id: string, tone?: typeof iconColors[number]) {
  try {
    if (!tone || tone === iconColors[0]) localStorage.removeItem(colorKey(id));
    else localStorage.setItem(colorKey(id), tone.name);
    return true;
  } catch { return false; }
}
