import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { registerDraftSave } from "../../app/useDraftGuard";
import { confirmAction } from "../../shared/confirmAction";
import { WordConflict, type VocabularyRepository, type WordEntry } from "./VocabularyRepository";

type Note = { entry: WordEntry; value: string };

export function useQuickNote(
  repo: VocabularyRepository | null,
  onSaved: (key: string, notes: string, complete: boolean) => void,
  onConflict: (conflict: WordConflict) => void,
) {
  const [draft, setDraft] = useState<Note | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState<WordConflict | null>(null);
  const latest = useRef<Note | null>(null);
  const pending = useRef<Promise<boolean> | null>(null);
  const queued = useRef(false);

  const replace = (note: Note | null) => {
    latest.current = note;
    setDraft(note);
    setFailed(false);
    setConflict(null);
  };
  const change = (entry: WordEntry, value: string) => {
    const original = latest.current?.entry ?? entry;
    if (conflict) {
      latest.current = { entry: original, value };
      setDraft(latest.current);
      return;
    }
    replace(!pending.current && value === original.notes ? null : { entry: original, value });
  };
  const resume = () => {
    const entry = conflict?.current;
    const note = latest.current;
    if (entry && note) replace(note.value === entry.notes ? null : { entry, value: note.value });
  };

  const save = useCallback((): Promise<boolean> => {
    if (pending.current) {
      queued.current = true;
      return pending.current;
    }
    if (!latest.current) return Promise.resolve(true);
    if (!repo || conflict) return Promise.resolve(false);
    setSaving(true);
    setFailed(false);
    // Blur and navigation can request the same save. Serialize writes and only
    // retry a newer revision on its own blur, Enter or navigation request.
    const flush = async () => {
      while (latest.current) {
        const { entry, value } = latest.current;
        queued.current = false;
        try {
          await repo.save({ ...entry, notes: value }, entry);
        } catch (e) {
          if (e instanceof WordConflict) {
            setConflict(e);
            onConflict(e);
          }
          setFailed(true);
          return false;
        }
        const complete = latest.current.value === value;
        onSaved(entry.term_key, value, complete);
        if (complete) {
          replace(null);
          return true;
        }
        replace({ entry: { ...entry, notes: value }, value: latest.current.value });
        if (!queued.current) return false;
      }
      return true;
    };
    pending.current = flush().finally(() => {
      pending.current = null;
      setSaving(false);
    });
    return pending.current;
  }, [repo, conflict, onConflict, onSaved]);

  useLayoutEffect(() => {
    if (!draft) return;
    return registerDraftSave(async () => {
      if (!await save()) return false;
      // The reading drawer can coexist with an unsaved translation background.
      return !document.querySelector('[data-unsaved="true"]:not([data-quick-note])');
    });
  }, [draft, save]);

  const discard = async () => {
    const current = latest.current;
    if (!pending.current && current && await confirmAction("确定放弃尚未保存的备注修改？")
      && current === latest.current && !pending.current) replace(null);
  };

  return { draft, saving, failed, conflict, resume, change, save, discard };
}
