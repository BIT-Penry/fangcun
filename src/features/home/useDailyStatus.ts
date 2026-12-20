import { useEffect, useReducer, useRef, useState } from "react";
import { localDateKey } from "../../shared/date";
import { useStatusStore } from "../status/StatusContext";

interface Value {
  emoji: string;
  words: string;
}

interface Draft extends Value {
  saved?: Value;
  pending?: number;
  message?: string;
}

const blank: Draft = { emoji: "", words: "" };

function dirty(draft: Draft) {
  return draft.emoji !== (draft.saved?.emoji ?? "") || draft.words.trim() !== (draft.saved?.words ?? "");
}

function useLocalDay() {
  const today = localDateKey();
  const [, refresh] = useReducer(value => value + 1, 0);

  useEffect(() => {
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const now = new Date();
      if (localDateKey(now) !== today) {
        refresh();
        return;
      }
      // A local day need not have 24 hours. Recalculate after sleep or a timezone change.
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      timer = window.setTimeout(sync, Math.max(1, next.getTime() - now.getTime()));
    };
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("resume", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("resume", sync);
    };
  }, [today]);

  return { today, refresh };
}

export function useDailyStatus() {
  const repository = useStatusStore();
  const { today, refresh } = useLocalDay();
  const [days, setDays] = useState<Record<string, Draft>>({});
  const [readError, setReadError] = useState("");
  const [attempt, retryRead] = useReducer(value => value + 1, 0);
  const writes = useRef(Promise.resolve());
  const serial = useRef(0);

  useEffect(() => {
    let active = true;
    setReadError("");
    setDays(current => Object.fromEntries(Object.entries(current).filter(([day, value]) =>
      day === today || value.pending || dirty(value))));
    void repository.getStatus(today).then(saved => {
      if (!active) return;
      // An action can arrive before the new day's load, including the click that wakes the app.
      setDays(current => current[today] ? current : {
        ...current, [today]: saved ? { emoji: saved.emoji, words: saved.words, saved } : blank,
      });
    }).catch(() => {
      if (active) setReadError(today);
    });
    return () => { active = false; };
  }, [today, repository, attempt]);

  const update = (date: string, patch: Partial<Draft>) => {
    setDays(current => ({ ...current, [date]: { ...(current[date] ?? blank), ...patch } }));
  };

  const save = (date: string, emoji: string, words: string) => {
    const trimmed = words.trim();
    const draft = days[date];
    if (!emoji) {
      if (draft) update(date, { message: trimmed ? "先选一个表情" : "" });
      return;
    }
    if (!draft?.pending && draft?.saved?.emoji === emoji && draft.saved.words === trimmed) {
      update(date, { emoji, words, message: "" });
      return;
    }

    const id = ++serial.current;
    update(date, { emoji, words, pending: id, message: "" });
    // Blur and a preset click can happen together. Commit in order, but never
    // replace newer edits or apply the result to a different day's editor.
    writes.current = writes.current.then(async () => {
      try {
        await repository.saveStatus(date, emoji, trimmed);
        setDays(current => {
          const value = current[date];
          const pending = value.pending === id ? undefined : value.pending;
          return { ...current, [date]: { ...value, saved: { emoji, words: trimmed }, pending } };
        });
      } catch {
        setDays(current => current[date]?.pending === id ? {
          ...current, [date]: { ...current[date], pending: undefined, message: "状态没有保存，请重试" },
        } : current);
      }
    });
  };

  const status = days[today] ?? blank;
  const previous = Object.entries(days).filter(([date, draft]) => date !== today && (draft.pending || dirty(draft)));
  return {
    today, status, previous, save, retryRead,
    failedRead: readError === today,
    savingStatus: Object.values(days).some(draft => draft.pending),
    statusDirty: dirty(status) || previous.length > 0,
    editWords: (words: string) => update(today, { words, message: "" }),
    onFocus: () => { if (localDateKey() !== today) refresh(); },
    onBlur: () => {
      if (localDateKey() !== today) refresh();
      else save(today, status.emoji, status.words);
    },
    chooseEmoji: (emoji: string) => {
      const day = localDateKey();
      save(day, emoji, days[day]?.words ?? "");
    },
    choosePreset: (preset: Value, presetEmojis: Set<string>) => {
      const day = localDateKey();
      const current = days[day]?.emoji;
      save(day, current && !presetEmojis.has(current) ? current : preset.emoji, preset.words);
    },
  };
}
