// Conservative hint: mixed English/formula text is still sent for translation.
export function isChineseOnly(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.length > 0 && letters.every((letter) => /\p{Script=Han}/u.test(letter)) && !/[$\\]/.test(text);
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
