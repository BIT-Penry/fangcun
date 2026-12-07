import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TranslationResult } from "./TranslationResult";

describe("TranslationResult", () => {
  it("separates legacy bilingual examples without altering other sections", () => {
    const { container } = render(<TranslationResult dictionary busy={false} text={'## 常见搭配\nHello! 你好\n\n## 双语例句（AI 例句）\n- **Hello**, how are you? **你好**，你好吗？\n- She said, "Hello?" 她说：“喂？”'} />);
    expect(container.querySelectorAll("li br")).toHaveLength(2);
    expect(screen.getByText("Hello! 你好")).toBeInTheDocument();
  });
  it("renders Markdown and math without loading remote images or HTML", () => {
    const { container } = render(<TranslationResult busy={false} text={'**状态** $x_t^2$\n\n![外部图片](https://example.com/pixel)\n\n<script>alert(1)</script>'} />);
    expect(container.querySelector("strong")).toHaveTextContent("状态");
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.querySelector("img,script")).toBeNull();
  });
  it("retains invalid formula source and warns only after streaming", () => {
    const text = '$\\frac{x}{$';
    const { container, rerender } = render(<TranslationResult busy text={text} />);
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<TranslationResult busy={false} text={text} />);
    expect(container.querySelector(".katex-error")).toHaveTextContent('\\frac{x}{');
    expect(screen.getByRole("alert")).toHaveTextContent("已保留源码");
  });
  it("renders LaTeX \\(...\\) and \\[...\\] formulas through KaTeX", () => {
    const { container } = render(
      <TranslationResult
        busy={false}
        text={"条件表示 \\( \\mathbf{c}_{4d}(\\{1\\}) \\) 与目标：\\[ \\mathcal{L}_{\\text{VAE}} = \\frac{1}{2} \\]"}
      />,
    );
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".katex-error")).toBeNull();
  });
});
