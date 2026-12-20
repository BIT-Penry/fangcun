import { useEffect, useRef, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { confirmAction } from "../../shared/confirmAction";

export function BookNameDialog({ initialName = "", onSave, onClose }: {
  initialName?: string; onSave: (name: string) => Promise<void>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const dirty = name !== initialName;
  const busy = saving || confirming;
  const requestClose = async () => {
    if (busy) return;
    if (dirty) {
      setConfirming(true);
      const discard = await confirmAction("放弃未保存的单词本名称？");
      setConfirming(false);
      if (!discard) return;
    }
    onClose();
  };
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => { element?.close(); previousFocus?.focus(); };
  }, []);
  useEffect(() => { if (!busy) input.current?.focus(); }, [busy]);
  return <dialog ref={dialog} className="book-name-dialog" aria-labelledby="book-dialog-title"
    data-unsaved={dirty || undefined} data-save-pending={saving || undefined} aria-busy={saving}
    onCancel={(event) => { event.preventDefault(); void requestClose(); }}>
    <header><span className="book-dialog-icon"><BookOpen size={24} /></span><button aria-label="关闭" disabled={busy} onClick={requestClose}><X size={18} /></button></header>
    <h2 id="book-dialog-title">{initialName ? "重命名单词本" : "新建单词本"}</h2>
    <p>给一组词留一个专属的位置。</p>
    <form onSubmit={async (event) => {
      event.preventDefault(); if (busy) return;
      setSaving(true); setError("");
      try { await onSave(name); }
      catch (e) {
        setError(`名称未保存。${e instanceof Error ? e.message : String(e)}`);
        setSaving(false);
      }
    }}>
      <label htmlFor="book-name">单词本名称</label>
      <input ref={input} id="book-name" value={name} disabled={busy} maxLength={40} placeholder="为这本词集起个名字"
        onChange={(e) => { setName(e.target.value); setError(""); }} />
      <small>{name.length} / 40 · 名称以后也可以修改</small>
      {error && <p role="alert" className="translation-error">{error}</p>}
      <footer><button type="button" className="button-secondary" disabled={busy} onClick={requestClose}>取消</button><button className="button-primary" disabled={busy || !name.trim()}>{saving ? "保存中…" : initialName ? "保存名称" : "创建单词本"}</button></footer>
    </form>
  </dialog>;
}
