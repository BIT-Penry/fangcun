import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function WordDialog({ title, term, saving, error, onClose, children }: {
  title: string; term: string; saving: boolean; error: string; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    element?.showModal();
    element?.querySelector<HTMLElement>("textarea, footer button")?.focus();
    return () => { element?.close(); previousFocus?.focus(); };
  }, []);
  return <dialog ref={dialog} className="book-name-dialog word-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <h2 id={titleId}>{title}</h2>
      <button type="button" aria-label="关闭" disabled={saving} onClick={onClose}><X size={18} /></button>
    </header>
    <strong className="word-dialog-term">{term}</strong>
    {children}
    {error && <p role="alert" className="translation-error">{error}</p>}
  </dialog>;
}
