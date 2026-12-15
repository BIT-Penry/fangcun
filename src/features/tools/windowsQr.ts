import { binarize, Byte, Charset, Decoder, Detector, Encoder, grayscale } from "@nuintun/qrcode";

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width, height);
  return ctx;
}

export function generateQr(text: string) {
  const code = new Encoder({ level: "M" }).encode(new Byte(text, Charset.UTF_8));
  // Four clear modules on each side and integer scaling keep the exported PNG scannable.
  const scale = Math.ceil(640 / (code.size + 8));
  const size = scale * (code.size + 8);
  const ctx = surface(size, size);
  ctx.fillStyle = "black";
  for (let y = 0; y < code.size; y++) {
    for (let x = 0; x < code.size; x++) {
      if (code.get(x, y)) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
    }
  }
  return ctx.canvas.toDataURL("image/png");
}

export function readQr(image: HTMLImageElement) {
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = surface(width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = grayscale(ctx.getImageData(0, 0, width, height));
  const candidates = new Detector().detect(binarize(pixels, width, height));
  const decoder = new Decoder();
  const results: string[] = [];
  let candidate = candidates.next();
  while (!candidate.done) {
    let decoded = false;
    try {
      const { content } = decoder.decode(candidate.value.matrix);
      if (content) results.push(content);
      decoded = true;
    } catch {
      // A false positive must not prevent reading other symbols in the same image.
    }
    candidate = candidates.next(decoded);
  }
  if (!results.length) throw new Error("没有找到可读的二维码");
  return results.join("\n");
}
