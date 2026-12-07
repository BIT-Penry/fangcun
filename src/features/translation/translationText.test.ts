import { describe, expect, it } from "vitest";
import { isChineseOnly, isDictionaryCandidate, normalizeMarkdownMath, renderedTranslationText, unwrapPdfText } from "./translationText";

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

  it("unwraps PDF line breaks, heals broken words, and preserves compound hyphens and paragraphs", () => {
    const pdf = [
      "We propose a visuomo-",
      "tor whole-",
      "body controller for sim-to-",
      "real deployment.",
      "",
      "第二段中文跨行",
      "不应插入多余空格。",
    ].join("\n");
    expect(unwrapPdfText(pdf)).toBe(
      "We propose a visuomotor whole-body controller for sim-to-real deployment.\n\n第二段中文跨行不应插入多余空格。",
    );
  });

  it("preserves bullet list breaks while unwrapping wrapped prose", () => {
    const list = "Summary:\n- first item\n- second item";
    expect(unwrapPdfText(list)).toBe("Summary:\n- first item\n- second item");
  });

  it("routes single words and concise two-word English terms to dictionary mode", () => {
    expect(isDictionaryCandidate("proprioception")).toBe(true);
    expect(isDictionaryCandidate("sim-to-real")).toBe(true);
    expect(isDictionaryCandidate("optical flow")).toBe(true);
    expect(isDictionaryCandidate("We propose a new method.")).toBe(false);
    expect(isDictionaryCandidate("in the loop")).toBe(false);
    expect(isDictionaryCandidate("$x_t$")).toBe(false);
    expect(isDictionaryCandidate("具身智能")).toBe(false);
  });

  it("normalizes LaTeX \\(...\\), \\[...\\], and padded inline dollars without altering code or currency", () => {
    const raw = "表示 \\( \\mathbf{c}_{4d}(\\{1\\}) \\) 与 $ x_t^2 $，公式：\\[ \\mathcal{L}_{\\text{VAE}} = \\frac{a}{b} \\] 价格 $ 10 与 `\\(code\\)`";
    const normalized = normalizeMarkdownMath(raw);
    expect(normalized).toContain("$\\mathbf{c}_{4d}(\\{1\\})$");
    expect(normalized).toContain("$x_t^2$");
    expect(normalized).toContain("$$\n\\mathcal{L}_{\\text{VAE}} = \\frac{a}{b}\n$$");
    expect(normalized).toContain("`\\(code\\)`");
  });
});
