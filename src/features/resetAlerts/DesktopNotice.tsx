import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, X } from "lucide-react";
import { useEffect, useState } from "react";
import appIcon from "../../../src-tauri/icons/128x128.png";
import "./desktopNotice.css";

export function DesktopNotice() {
  const query = new URLSearchParams(window.location.search);
  const [error, setError] = useState("");
  function act(action: "open" | "close" | "testVisible") {
    void invoke("reset_popup_action", { action }).catch((reason) => {
      setError(typeof reason === "string" ? reason : "操作失败，请在方寸中查看");
    });
  }
  useEffect(() => {
    if (query.get("title")?.endsWith(" · 测试")) {
      const frame = requestAnimationFrame(() => act("testVisible"));
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  return <main className="reset-desktop-notice">
    <header>
      <img src={appIcon} width="23" height="23" alt="" />方寸
      <button type="button" onClick={() => act("open")}>查看<ChevronRight size={14} /></button>
      <button type="button" aria-label="关闭提醒" onClick={() => act("close")}><X size={17} /></button>
    </header>
    <h1>{query.get("title") || "额度重置提醒"}</h1>
    {error ? <p role="alert">{error}</p> : <p>{query.get("message")}</p>}
  </main>;
}
