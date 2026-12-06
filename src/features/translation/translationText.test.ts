import { describe, expect, it } from "vitest";
import { isChineseOnly, renderedTranslationText } from "./translationText";

describe("translation text helpers", () => {
  it("only bypasses clear Chinese text, not mixed languages or formulas", () => {
    expect(isChineseOnly("本科毕业设计")).toBe(true);
    for (const text of ["UAV 无人机", "机器人 $x_t$", "", "123", "日本語です", "中文 русский"]) expect(isChineseOnly(text)).toBe(false);
  });
  it("copies readable text and a single formula source", () => {
    const root = document.createElement("div");
    root.innerHTML = '<p><strong>策略</strong></p><p><span class="katex"><span>duplicated visual</span><annotation>x_t</annotation></span></p>';
    expect(renderedTranslationText(root)).toBe("策略\nx_t");
  });
});
