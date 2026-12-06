export function readTranslationImage(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp", "image/bmp"].includes(file.type)) {
    return Promise.reject(new Error("请选择 PNG、JPG、WEBP 或 BMP 图片"));
  }
  if (!file.size || file.size > 8 * 1024 * 1024) {
    return Promise.reject(new Error("请选择非空且不超过 8 MB 的截图"));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("无法读取截图"));
    reader.onerror = () => reject(new Error("无法读取截图"));
    reader.readAsDataURL(file);
  });
}
