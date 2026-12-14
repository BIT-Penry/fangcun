import { render, waitFor } from "@testing-library/react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { afterEach, expect, it, vi } from "vitest";
import { AppBootstrap } from "../../app/AppBootstrap";

vi.mock("../../app/AppShell", () => ({ AppShell: () => null }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(), emitTo: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it.each([
  { rows: 1, response: true },
  { rows: 0, response: false },
  { rows: null, response: null },
])("confirms quick collection only after SQLite responds ($rows)", async ({ rows, response }) => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(emitTo).mockResolvedValue(undefined);
  const execute = vi.fn();
  let settle!: () => void;
  execute.mockReturnValue(new Promise((resolve, reject) => {
    settle = () => rows === null ? reject(new Error("write failed")) : resolve({ rowsAffected: rows });
  }));
  render(<AppBootstrap loadDatabase={async () => ({ select: vi.fn().mockResolvedValue([]), execute })} />);
  await waitFor(() => expect(listen).toHaveBeenCalledWith("fangcun:quick-save-vocabulary", expect.any(Function)));
  const [event, handler] = vi.mocked(listen).mock.calls[0];
  const ack = handler({ id: 1, event, payload: { term: "toy", definition: "玩具", context: "", replyEvent: "fangcun:vocabulary-saved-1" } });
  expect(execute).toHaveBeenCalledWith(expect.stringContaining("ON CONFLICT(term_key) DO NOTHING"), expect.any(Array));
  expect(emitTo).not.toHaveBeenCalled();
  settle();
  await ack;
  expect(emitTo).toHaveBeenCalledWith({ kind: "App" }, "fangcun:vocabulary-saved-1", response);
});
