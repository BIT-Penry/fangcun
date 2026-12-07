// Conservative hint: mixed English/formula text is still sent for translation.
export function isChineseOnly(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.length > 0 && letters.every((letter) => /\p{Script=Han}/u.test(letter)) && !/[$\\]/.test(text);
}

const COMPOUND_HYPHEN_PREFIXES = new Set([
  "whole", "real", "closed", "open", "zero", "few", "one", "two", "three", "multi",
  "cross", "self", "non", "co", "pre", "post", "re", "sub", "inter", "intra", "semi",
  "quasi", "well", "high", "low", "long", "short", "large", "small", "end", "task",
  "goal", "model", "data", "time", "step", "free", "based", "first", "second", "third",
  "fine", "world", "body", "hand", "eye", "sim", "vision", "language", "action",
]);

function shouldPreserveLineEndHyphen(line: string, nextLine: string): boolean {
  if (/^[A-Z]/.test(nextLine)) return true;
  const match = /([A-Za-z-]+)[-\u00AD]$/.exec(line);
  if (!match) return false;
  const tokenBeforeHyphen = match[1];
  if (tokenBeforeHyphen.includes("-")) return true;
  return COMPOUND_HYPHEN_PREFIXES.has(tokenBeforeHyphen.toLowerCase());
}

/**
 * Unwraps PDF hard line-breaks and repairs broken end-of-line hyphenation
 * while preserving real blank-line paragraphs, list items, and compound modifiers.
 */
export function unwrapPdfText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n");
  if (!normalized.includes("\n")) return normalized.trim();

  const paragraphs = normalized.split(/\n[ \t]*\n+/);
  const unwrappedParagraphs = paragraphs.map((paragraph) => {
    const lines = paragraph
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length <= 1) return lines[0] ?? "";

    let result = lines[0];
    for (let index = 1; index < lines.length; index++) {
      const next = lines[index];
      if (/^(?:[-*•▪◦]|\d+[.)])\s+/.test(next)) {
        result += `\n${next}`;
        continue;
      }
      if (/[A-Za-z][-\u00AD]$/.test(result) && /^[A-Za-z]/.test(next)) {
        if (shouldPreserveLineEndHyphen(result, next)) {
          result = `${result.replace(/\u00AD$/, "-")}${next}`;
        } else {
          result = `${result.slice(0, -1)}${next}`;
        }
        continue;
      }
      if (/\p{Script=Han}$/u.test(result) && /^\p{Script=Han}/u.test(next)) {
        result += next;
      } else {
        result += ` ${next}`;
      }
    }
    return result.replace(/[ \t]{2,}/g, " ");
  });

  return unwrappedParagraphs.filter((paragraph) => paragraph.length > 0).join("\n\n").trim();
}

/**
 * Detects concise 1–2 word English terms/phrases suitable for instant Dictionary lookup
 * instead of full sentence translation.
 */
export function isDictionaryCandidate(text: string): boolean {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 32 || clean.includes("\n")) return false;
  if (/[.!?;。！？；]$/.test(clean) || /[$\\{}=<>]/.test(clean)) return false;
  return /^[A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*)?$/.test(clean);
}

export function normalizeMarkdownMath(text: string): string {
  if (!text) return text;
  // Split out fenced code blocks and inline code spans so math normalization never touches code.
  const segments = text.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      let normalized = segment.replace(/\\\[([\s\S]+?)\\\]/g, (_match, inner: string) => {
        const trimmed = inner.trim();
        return trimmed ? `\n\n$$\n${trimmed}\n$$\n\n` : "";
      });
      normalized = normalized.replace(/\\\(([^\n]+?)\\\)/g, (_match, inner: string) => {
        const trimmed = inner.trim();
        return trimmed ? `$${trimmed}$` : "";
      });
      // Trim accidental whitespace inside single-dollar math (`$ x_t^2 $` -> `$x_t^2$`) for remark-math.
      normalized = normalized.replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (match, inner: string) => {
        const trimmed = inner.trim();
        if (!trimmed || trimmed === inner) return match;
        if (/[\\^_{}=∈∉∅≤≥×∑∫∏α-ωΑ-Ω]/.test(trimmed)) {
          return `$${trimmed}$`;
        }
        return match;
      });
      return normalized;
    })
    .join("");
}

export function renderedTranslationText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".katex").forEach((math) => {
    math.replaceWith(document.createTextNode(math.querySelector("annotation")?.textContent ?? math.textContent ?? ""));
  });
  clone.querySelectorAll("p, li, h1, h2, h3, h4, tr, blockquote").forEach((node) => node.append("\n"));
  clone.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  return (clone.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}
