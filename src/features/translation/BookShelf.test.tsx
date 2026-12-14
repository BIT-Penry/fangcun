import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BookShelf } from "./BookShelf";

const books = [{ id: "default", name: "默认单词本" }, { id: "paper", name: "论文术语" }];
describe("wordbook shelf", () => {
  it("keeps the supplied order and shows the review count and last opened book", () => {
    const onOpen = vi.fn();
    const entries = [
      { term_key: "policy", term: "policy", definition: "策略", context: "", notes: "", mastered: 1, updated_at: "", book_id: "paper" },
      { term_key: "word", term: "word", definition: "词", context: "", notes: "", mastered: 0, updated_at: "" },
    ];
    render(<BookShelf books={books} entries={entries} query="" ready lastOpenedId="paper" onOpen={onOpen} onCreate={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "我的单词本 2 本" })).toBeInTheDocument();
    const cards = screen.getAllByRole("button", { name: /待复习/ });
    expect(cards[0]).toHaveAccessibleName("默认单词本 1 词 · 1 待复习 · 0 已掌握 word");
    expect(cards[1]).toHaveAccessibleName("论文术语 上次打开 1 词 · 0 待复习 · 1 已掌握 policy");
    fireEvent.click(cards[1]);
    expect(onOpen).toHaveBeenCalledWith("paper");
  });
  it("filters books without hiding the create action", () => {
    const onCreate = vi.fn();
    render(<BookShelf books={books} entries={[]} query="不存在" ready onOpen={vi.fn()} onCreate={onCreate} />);
    expect(screen.queryByRole("button", { name: /论文术语/ })).toBeNull();
    expect(screen.getByText("没有匹配的单词本")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "新建单词本" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });
});
