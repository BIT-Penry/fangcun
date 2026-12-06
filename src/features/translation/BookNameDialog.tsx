import { useEffect, useRef, useState } from "react";
import { BookOpen, X } from "lucide-react";

export function BookNameDialog({ initialName = "", onSave, onClose }: {
  initialName?: string; onSave: (name: string) => Promise<void>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    element?.showModal();
    input.current?.focus();
    return () => { element?.close(); previousFocus?.focus(); };
  }, []);
  return <dialog ref={dialog} className="book-name-dialog" aria-labelledby="book-dialog-title" onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <header><span className="book-dialog-icon"><BookOpen size={24} /></span><button aria-label="关闭" disabled={saving} onClick={onClose}><X size={18} /></button></header>
    <h2 id="book-dialog-title">{initialName ? "重命名单词本" : "新建单词本"}</h2>
    <p>给一组词留一个专属的位置。</p>
    <form onSubmit={async (event) => {
      event.preventDefault(); if (saving) return;
      setSaving(true); setError("");
      try { await onSave(name); } catch (e) { setError(String(e)); setSaving(false); }
    }}>
      <label htmlFor="book-name">单词本名称</label>
      <input ref={input} id="book-name" value={name} maxLength={40} placeholder="为这本词集起个名字" onChange={(e) => setName(e.target.value)} />
      <small>{name.length} / 40 · 名称以后也可以修改</small>
      {error && <p role="alert" className="translation-error">{error}</p>}
      <footer><button type="button" className="button-secondary" disabled={saving} onClick={onClose}>取消</button><button className="button-primary" disabled={saving || !name.trim()}>{saving ? "保存中…" : initialName ? "保存名称" : "创建单词本"}</button></footer>
    </form>
  </dialog>;
}
