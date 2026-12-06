import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TranslationImageViewer } from "./TranslationImageViewer";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
describe("screenshot inspection", () => {
  it("zooms locally within bounds and closes without modifying the source", () => {
    const close = vi.fn();
    render(<TranslationImageViewer src="data:image/png;base64,test" onClose={close} />);
    expect(screen.getByRole("button", { name: "关闭截图预览" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "缩小截图" })).toBeDisabled();
    const enlarge = screen.getByRole("button", { name: "放大截图" });
    for (let i = 0; i < 4; i++) fireEvent.click(enlarge);
    expect(screen.getByText("300%")).toBeInTheDocument();
    expect(enlarge).toBeDisabled();
    expect(screen.getByRole("img")).toHaveAttribute("src", "data:image/png;base64,test");
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { bubbles: false, cancelable: true }));
    expect(close).toHaveBeenCalledOnce();
  });
});
