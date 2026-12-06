import { describe, expect, it } from "vitest";
import { readTranslationImage } from "./translationImage";

describe("translation images", () => {
  it("rejects unsupported, empty and oversized files", async () => {
    await expect(readTranslationImage(new File(["svg"], "a.svg", { type: "image/svg+xml" }))).rejects.toThrow("请选择 PNG");
    await expect(readTranslationImage(new File([], "a.png", { type: "image/png" }))).rejects.toThrow("非空");
    await expect(readTranslationImage(new File([new Uint8Array(8 * 1024 * 1024 + 1)], "a.png", { type: "image/png" }))).rejects.toThrow("8 MB");
  });
});
