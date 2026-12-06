import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BookShelf } from "./BookShelf";

const books = [{ id: "default", name: "默认单词本" }, { id: "paper", name: "论文术语" }];
describe("wordbook shelf", () => {
  it("separates default and custom books and opens the chosen book", () => {
    const onOpen = vi.fn();
    render(<BookShelf books={books} entries={[{ term_key: "policy", term: "policy", definition: "策略", context: "", notes: "", mastered: 1, updated_at: "", book_id: "paper" }]} query="" ready onOpen={onOpen} onCreate={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "默认单词本" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "自建单词本 1 本" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /论文术语\s*1 词 · 1 已掌握\s*policy/ }));
    expect(onOpen).toHaveBeenCalledWith("paper");
  });
  it("filters books without hiding the create action", () => {
    const onCreate = vi.fn();
    render(<BookShelf books={books} entries={[]} query="不存在" ready onOpen={vi.fn()} onCreate={onCreate} />);
    expect(screen.queryByRole("button", { name: /论文术语/ })).toBeNull();
    expect(screen.getByText("没有匹配的自建单词本")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "新建单词本" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });
});
