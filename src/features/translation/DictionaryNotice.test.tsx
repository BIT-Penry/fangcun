import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DictionaryNotice } from "./DictionaryNotice";

afterEach(() => vi.useRealTimers());
describe("dictionary feedback", () => {
  it("announces feedback and dismisses after six seconds", () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    render(<DictionaryNotice message="单词本已删除" onDismiss={dismiss} />);
    expect(screen.getByRole("status")).toHaveTextContent("单词本已删除");
    act(() => vi.advanceTimersByTime(5999));
    expect(dismiss).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(dismiss).toHaveBeenCalledOnce();
  });
  it("pauses while focused and supports manual dismissal", () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    render(<DictionaryNotice message="已收藏" onDismiss={dismiss} />);
    const close = screen.getByRole("button", { name: "关闭提示" });
    fireEvent.focus(close);
    act(() => vi.advanceTimersByTime(10000));
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(close);
    expect(dismiss).toHaveBeenCalledOnce();
  });
});
