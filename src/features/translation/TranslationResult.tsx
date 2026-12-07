import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkBreaks from "remark-breaks";
import rehypeKatex from "rehype-katex";
import katex from "katex";
import "katex/dist/katex.min.css";
import { separateDictionaryExamples } from "./dictionaryExamples";
import { normalizeMarkdownMath } from "./translationText";

export function TranslationResult({ text, busy, dictionary = false }: { text: string; busy: boolean; dictionary?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [invalidMath, setInvalidMath] = useState(false);
  useEffect(() => {
    if (busy) { setInvalidMath(false); return; }
    const invalid = !!root.current?.querySelector(".katex-error") ||
      Array.from(root.current?.querySelectorAll('annotation[encoding="application/x-tex"]') ?? []).some((node) => {
        try { katex.renderToString(node.textContent ?? "", { trust: false, throwOnError: true }); return false; }
        catch { return true; }
      });
    setInvalidMath(invalid);
  }, [text, busy]);
  return <>
    <div ref={root} className="translation-markdown">
      <ReactMarkdown skipHtml remarkPlugins={dictionary ? [remarkGfm, remarkMath, remarkBreaks] : [remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { trust: false, strict: "ignore" }]]}
        components={{ img: ({ alt }) => <span>{alt}</span>, a: ({ children }) => <span>{children}</span> }}>
        {normalizeMarkdownMath(dictionary ? separateDictionaryExamples(text) : text)}
      </ReactMarkdown>
    </div>
    {invalidMath && <p role="alert" className="translation-error">部分公式无法渲染，已保留源码；请核对原文或使用工具箱的公式截图识别。</p>}
  </>;
}
