import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export function useUnsavedChanges({ dirty, saving, onSave, label, sourceDirty = false, failureHint }: {
  dirty: boolean;
  sourceDirty?: boolean;
  failureHint?: string;
  saving: boolean;
  onSave: () => Promise<boolean>;
  label: string;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const guarded = dirty || sourceDirty;

  const requestLeave = useCallback((leave: () => void) => {
    if (saving) return;
    if (!guarded) return leave();
    setFailed(false);
    setPending(() => leave);
  }, [guarded, saving]);

  useEffect(() => {
    if (!guarded) return;
    // Both the sidebar and language tabs use React Router links.
    const guard = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      // Let the shell flush the reading drawer before a background-edit dialog can navigate.
      if (document.querySelector('[data-quick-note][data-unsaved="true"]')) return;
      const link = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target || link.hasAttribute("download") || link.origin !== window.location.origin || link.pathname === pathname) return;
      event.preventDefault();
      requestLeave(() => navigate(link.pathname + link.search + link.hash));
    };
    document.addEventListener("click", guard, true);
    return () => document.removeEventListener("click", guard, true);
  }, [guarded, navigate, pathname, requestLeave]);

  useEffect(() => {
    if (!pending) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [pending]);

  const finish = async (save: boolean) => {
    if (saving || !pending) return;
    if (save && !await onSave().catch(() => false)) {
      setFailed(true);
      return;
    }
    setPending(null);
    pending();
  };
  const leaveDialog = pending && (
    <dialog ref={dialog} className="book-name-dialog leave-dialog" aria-label="未保存的更改"
      onCancel={(event) => { event.preventDefault(); if (!saving) setPending(null); }}>
      <h2>{dirty ? `要保存${label}吗？` : "要放弃当前原文吗？"}</h2>
      <p>{sourceDirty
        ? dirty ? "离开后会清空原文。保存背景不会保留原文。" : "原文尚未完成翻译，离开后将清空。"
        : "放弃更改后，本次编辑的内容将丢失。"}</p>
      {failed && <p role="alert">{failureHint ?? "保存失败，内容仍在。请继续编辑或重试。"}</p>}
      <footer>
        <button type="button" className={dirty ? "dictionary-clear" : "button-primary"} disabled={saving} onClick={() => setPending(null)}>继续编辑</button>
        <button type="button" className="button-secondary" disabled={saving} onClick={() => void finish(false)}>放弃更改</button>
        {dirty && <button type="button" className="button-primary" disabled={saving} onClick={() => void finish(true)}>{saving ? "保存中…" : "保存后离开"}</button>}
      </footer>
    </dialog>
  );
  return { requestLeave, leaveDialog };
}
