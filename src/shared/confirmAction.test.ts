import { afterEach, expect, it, vi } from "vitest";
import { confirmAction } from "./confirmAction";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("桌面异步等待中不接受重复操作，取消后可以再次询问", async () => {
  let decide!: (answer: boolean) => void;
  const ask = vi.spyOn(window, "confirm")
    .mockImplementationOnce(() => new Promise<boolean>(resolve => { decide = resolve; }) as unknown as boolean)
    .mockResolvedValueOnce(true);
  const original = confirmAction("删除？");
  expect(await confirmAction("再次删除？")).toBe(false);
  expect(ask).toHaveBeenCalledOnce();
  decide(false);
  expect(await original).toBe(false);
  expect(await confirmAction("删除？")).toBe(true);
});

it("插件出错或未明确同意时不得执行", async () => {
  vi.spyOn(window, "confirm").mockRejectedValueOnce(new Error("dialog unavailable"))
    .mockReturnValueOnce("yes" as unknown as boolean);
  const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
  expect(await confirmAction("删除？")).toBe(false);
  expect(alert).toHaveBeenCalledWith(expect.stringContaining("操作已取消"));
  expect(await confirmAction("删除？")).toBe(false);
});

it("桌面走已注册的消息命令，只有确认按钮可以授权", async () => {
  const invoke = vi.fn().mockResolvedValueOnce("取消").mockResolvedValueOnce("确认");
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const shim = vi.spyOn(window, "confirm");
  expect(await confirmAction("删除？")).toBe(false);
  expect(await confirmAction("删除？")).toBe(true);
  expect(invoke).toHaveBeenCalledWith("plugin:dialog|message", {
    title: "方寸", kind: "warning", message: "删除？", buttons: { OkCancelCustom: ["确认", "取消"] },
  }, undefined);
  expect(shim).not.toHaveBeenCalled();
});
