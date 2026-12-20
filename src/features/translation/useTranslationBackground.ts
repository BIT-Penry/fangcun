import { useCallback, useEffect, useRef, useState } from "react";
import { getTranslationBackground, saveTranslationBackground } from "./translationService";

type Draft = { original: string; value: string };
const conflictMessage = "翻译背景已在其他窗口更改";
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useTranslationBackground() {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const revision = useRef(0);
  const writing = useRef(false);
  const conflict = draft !== null && saved !== draft.original;

  const refresh = useCallback(async () => {
    if (writing.current) return;
    const request = ++revision.current;
    try {
      const value = await getTranslationBackground();
      if (request !== revision.current) return;
      setSaved(value);
      setDraft((current) => current?.value === value ? null : current);
      setReadFailed(false);
      setMessage("");
    } catch (error) {
      if (request !== revision.current) return;
      setReadFailed(true);
      setMessage(describe(error));
    }
  }, []);

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { revision.current++; window.removeEventListener("focus", refresh); };
  }, [refresh]);

  const change = (value: string) => {
    if (saved === null || writing.current) return;
    setDraft(value === saved ? null : { original: draft?.original ?? saved, value });
    if (!readFailed) setMessage("");
  };

  const save = async (overwrite = false) => {
    if (!draft) return true;
    if (saved === null || writing.current || readFailed || (conflict && !overwrite)) return false;
    if ([...draft.value].length > 2000) {
      setMessage("翻译背景最多 2000 字，请精简后保存");
      return false;
    }
    // Even an explicit overwrite must compare against the version shown to the user.
    revision.current++;
    writing.current = true;
    setSaving(true);
    setMessage("");
    try {
      await saveTranslationBackground(draft.value, overwrite ? saved : draft.original);
      setSaved(draft.value);
      setDraft(null);
      setMessage("已保存，下次翻译生效。");
      return true;
    } catch (error) {
      const text = describe(error);
      if (text === conflictMessage) {
        writing.current = false;
        await refresh();
      } else setMessage(text);
      return false;
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };

  return {
    saved, value: draft?.value ?? saved ?? "", dirty: !!draft, conflict, saving, message, readFailed,
    change, save, refresh,
  };
}
