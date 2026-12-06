import { useEffect, useRef } from "react";
import { Trash2, X } from "lucide-react";

export function BookDeleteDialog({ name, count, saving, error, onClose, onConfirm }: {
  name: string; count: number; saving: boolean; error: string;
  onClose: () => void; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    element?.showModal();
    cancel.current?.focus();
    return () => { element?.close(); previousFocus?.focus(); };
  }, []);
  return <dialog ref={dialog} className="book-name-dialog book-delete-dialog" aria-labelledby="book-delete-title" aria-describedby="book-delete-description" onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <header><span className="book-delete-icon"><Trash2 size={22} /></span><button aria-label="关闭" disabled={saving} onClick={onClose}><X size={18} /></button></header>
    <h2 id="book-delete-title">删除这个单词本？</h2>
    <p className="book-delete-name">{name}</p>
    <div id="book-delete-description" className="book-delete-description">
      <strong>{count ? `${count} 个单词会保留` : "这是一本空的单词本"}</strong>
      <p>{count ? "其中的单词会移到默认单词本，释义、备注和学习状态均保留。" : "删除不会影响其他单词本或已收藏的单词。"}</p>
    </div>
    <p className="book-delete-warning">单词本删除后无法恢复。</p>
    {error && <p role="alert" className="translation-error">{error}</p>}
    <footer><button ref={cancel} className="button-secondary" disabled={saving} onClick={onClose}>保留单词本</button><button className="book-delete-action" disabled={saving} onClick={onConfirm}>{saving ? "正在删除…" : "确认删除单词本"}</button></footer>
  </dialog>;
}
