import { useCallback, useEffect, useRef, useState } from "react";
import { localDateKey } from "../../shared/date";
import { useStatusStore } from "../status/StatusContext";

interface Value {
  emoji: string;
  words: string;
}

interface PendingPreset {
  emoji: string;
  presetEmojis: ReadonlySet<string>;
}

interface QueuedSave {
  emoji: string;
  words: string;
  emojiEdited: boolean;
  wordsEdited: boolean;
  pendingPreset?: PendingPreset;
}

type LoadState = "idle" | "loading" | "loaded" | "error";

interface Draft extends Value {
  saved?: Value | null;
  load: LoadState;
  emojiEdited?: boolean;
  wordsEdited?: boolean;
  pendingPreset?: PendingPreset;
  queuedSave?: QueuedSave;
  pending?: number;
  message?: string;
}

const DAY_RECHECK_MS = 60_000;
const blank: Draft = { emoji: "", words: "", load: "idle" };

function emptyDraft(): Draft {
  return { emoji: "", words: "", load: "idle" };
}

function hasUserIntent(draft: Draft | undefined): boolean {
  return Boolean(draft && (draft.emojiEdited || draft.wordsEdited || draft.pendingPreset || draft.queuedSave));
}

function dirty(draft: Draft): boolean {
  if (draft.load !== "loaded") return hasUserIntent(draft);
  return draft.emoji !== (draft.saved?.emoji ?? "") || draft.words.trim() !== (draft.saved?.words ?? "");
}

function resolveFields(
  fields: Pick<QueuedSave, "emoji" | "words" | "emojiEdited" | "wordsEdited" | "pendingPreset">,
  saved: Value | null,
): Value {
  let emoji: string;
  if (fields.emojiEdited) {
    emoji = fields.emoji;
  } else if (fields.pendingPreset) {
    const storedEmoji = saved?.emoji ?? "";
    emoji = storedEmoji && !fields.pendingPreset.presetEmojis.has(storedEmoji)
      ? storedEmoji
      : fields.pendingPreset.emoji;
  } else {
    emoji = saved?.emoji ?? "";
  }
  const words = fields.wordsEdited ? fields.words : (saved?.words ?? "");
  return { emoji, words };
}

function mergeLoaded(existing: Draft | undefined, loaded: Value | null): { draft: Draft; commit?: Value } {
  const saved = loaded ? { emoji: loaded.emoji, words: loaded.words } : null;
  if (!existing) {
    return {
      draft: {
        emoji: saved?.emoji ?? "",
        words: saved?.words ?? "",
        saved,
        load: "loaded",
      },
    };
  }
  const resolved = resolveFields({
    emoji: existing.emoji,
    words: existing.words,
    emojiEdited: Boolean(existing.emojiEdited),
    wordsEdited: Boolean(existing.wordsEdited),
    pendingPreset: existing.pendingPreset,
  }, saved);
  const commit = existing.queuedSave ? resolveFields(existing.queuedSave, saved) : undefined;
  return {
    draft: {
      ...existing,
      emoji: resolved.emoji,
      words: resolved.words,
      saved,
      load: "loaded",
      emojiEdited: false,
      wordsEdited: false,
      pendingPreset: undefined,
      queuedSave: undefined,
    },
    commit,
  };
}

function useLocalDay() {
  const [today, setToday] = useState(localDateKey);
  const todayRef = useRef(today);
  todayRef.current = today;

  const syncDay = useCallback(() => {
    const current = localDateKey();
    if (current !== todayRef.current) {
      todayRef.current = current;
      setToday(current);
    }
    return current;
  }, []);

  useEffect(() => {
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const now = new Date();
      if (localDateKey(now) !== todayRef.current) {
        syncDay();
        return;
      }
      // A local day need not have 24 hours (DST, sleep, or timezone change).
      // Wake at local midnight and cap rechecks so silent clock/timezone shifts still recover.
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      timer = window.setTimeout(sync, Math.min(DAY_RECHECK_MS, Math.max(1, next.getTime() - now.getTime())));
    };
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("resume", sync);
    document.addEventListener("pointerdown", sync, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("resume", sync);
      document.removeEventListener("pointerdown", sync, true);
    };
  }, [today, syncDay]);

  return { today, syncDay };
}

export function useDailyStatus() {
  const repository = useStatusStore();
  const { today, syncDay } = useLocalDay();
  const [days, setDays] = useState<Record<string, Draft>>({});
  const daysRef = useRef<Record<string, Draft>>(days);
  const todayRef = useRef(today);
  todayRef.current = today;
  const repoRef = useRef(repository);
  const mountedRef = useRef(true);
  const writesRef = useRef(new Map<string, Promise<void>>());
  const writeSerialRef = useRef(0);
  const loadInFlightRef = useRef(new Map<string, number>());
  const loadSerialRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadInFlightRef.current.clear();
    };
  }, []);

  const mutateDays = useCallback((updater: (current: Record<string, Draft>) => Record<string, Draft>) => {
    const next = updater(daysRef.current);
    daysRef.current = next;
    setDays(next);
    return next;
  }, []);

  const commitValues = useCallback((date: string, emoji: string, words: string) => {
    const draft = daysRef.current[date];
    if (!draft || draft.load !== "loaded") return;
    const trimmed = words.trim();
    if (!emoji) {
      mutateDays(current => {
        const value = current[date];
        if (!value) return current;
        return { ...current, [date]: { ...value, message: trimmed ? "先选一个表情" : "" } };
      });
      return;
    }
    if (!draft.pending && draft.saved?.emoji === emoji && draft.saved.words === trimmed) {
      mutateDays(current => {
        const value = current[date];
        if (!value) return current;
        const cleaned: Draft = { ...value, message: "" };
        if (date !== todayRef.current && !dirty(cleaned)) {
          const { [date]: _removed, ...rest } = current;
          return rest;
        }
        return { ...current, [date]: cleaned };
      });
      return;
    }

    const id = ++writeSerialRef.current;
    mutateDays(current => {
      const value = current[date];
      if (!value) return current;
      return { ...current, [date]: { ...value, pending: id, message: "" } };
    });

    // Serialize writes per date so same-day blur + preset stay ordered while
    // a slow yesterday write never blocks today's independent save.
    const previousWrite = writesRef.current.get(date) ?? Promise.resolve();
    const nextWrite = previousWrite.then(async () => {
      try {
        await repository.saveStatus(date, emoji, trimmed);
        if (!mountedRef.current || repoRef.current !== repository) return;
        mutateDays(current => {
          const value = current[date];
          if (!value) return current;
          const pending = value.pending === id ? undefined : value.pending;
          const updated: Draft = {
            ...value,
            saved: { emoji, words: trimmed },
            pending,
            message: pending ? value.message : "",
          };
          if (date !== todayRef.current && !pending && !dirty(updated)) {
            const { [date]: _removed, ...rest } = current;
            return rest;
          }
          return { ...current, [date]: updated };
        });
      } catch {
        if (!mountedRef.current || repoRef.current !== repository) return;
        mutateDays(current => {
          const value = current[date];
          if (!value || value.pending !== id) return current;
          return {
            ...current,
            [date]: { ...value, pending: undefined, message: "状态没有保存，请重试" },
          };
        });
      }
    });
    writesRef.current.set(date, nextWrite);
  }, [mutateDays, repository]);

  const loadDate = useCallback((date: string, options: { force?: boolean } = {}) => {
    const existing = daysRef.current[date];
    if (!options.force) {
      if (existing?.load === "loaded") return;
      if (existing?.load === "loading" && loadInFlightRef.current.has(date)) return;
      if (existing?.load === "error") return;
    }

    const token = ++loadSerialRef.current;
    loadInFlightRef.current.set(date, token);
    mutateDays(current => {
      const value = current[date] ?? emptyDraft();
      return { ...current, [date]: { ...value, load: "loading" } };
    });

    void repository.getStatus(date).then(saved => {
      if (!mountedRef.current || repoRef.current !== repository) return;
      if (loadInFlightRef.current.get(date) !== token) return;
      loadInFlightRef.current.delete(date);

      const latest = daysRef.current[date];
      if (date !== todayRef.current && !hasUserIntent(latest) && !latest?.pending) {
        if (latest) {
          mutateDays(current => {
            const value = current[date];
            if (!value || hasUserIntent(value) || value.pending) return current;
            const { [date]: _removed, ...rest } = current;
            return rest;
          });
        }
        return;
      }
      if (latest?.load === "loaded" || latest?.pending) return;

      let pendingCommit: Value | undefined;
      mutateDays(current => {
        const value = current[date];
        if (value?.load === "loaded" || value?.pending) return current;
        const { draft, commit } = mergeLoaded(value, saved);
        pendingCommit = commit;
        return { ...current, [date]: draft };
      });
      if (pendingCommit) {
        commitValues(date, pendingCommit.emoji, pendingCommit.words);
      }
    }).catch(() => {
      if (!mountedRef.current || repoRef.current !== repository) return;
      if (loadInFlightRef.current.get(date) !== token) return;
      loadInFlightRef.current.delete(date);

      const latest = daysRef.current[date];
      if (date !== todayRef.current && !hasUserIntent(latest) && !latest?.pending) {
        if (latest) {
          mutateDays(current => {
            const value = current[date];
            if (!value || hasUserIntent(value) || value.pending) return current;
            const { [date]: _removed, ...rest } = current;
            return rest;
          });
        }
        return;
      }

      mutateDays(current => {
        const value = current[date] ?? emptyDraft();
        if (value.load === "loaded") return current;
        return { ...current, [date]: { ...value, load: "error" } };
      });
    });
  }, [commitValues, mutateDays, repository]);

  useEffect(() => {
    if (repoRef.current !== repository) {
      repoRef.current = repository;
      writesRef.current.clear();
      loadInFlightRef.current.clear();
      mutateDays(() => ({}));
    } else {
      mutateDays(current => Object.fromEntries(
        Object.entries(current).filter(([day, value]) => day === today || Boolean(value.pending) || dirty(value)),
      ));
    }
    loadDate(today);
  }, [today, repository, loadDate, mutateDays]);

  const save = useCallback((date: string, emoji: string, words: string) => {
    mutateDays(current => {
      const value = current[date] ?? emptyDraft();
      if (value.load === "loaded") {
        return { ...current, [date]: { ...value, emoji, words, pendingPreset: undefined, message: "" } };
      }
      const nextEmoji = emoji || value.emoji;
      const nextWords = words || value.words;
      const emojiEdited = Boolean(value.emojiEdited || emoji);
      const wordsEdited = Boolean(value.wordsEdited || words);
      return {
        ...current,
        [date]: {
          ...value,
          emoji: nextEmoji,
          words: nextWords,
          emojiEdited,
          wordsEdited,
          pendingPreset: undefined,
          queuedSave: { emoji: nextEmoji, words: nextWords, emojiEdited, wordsEdited },
          message: "",
        },
      };
    });
    const latest = daysRef.current[date];
    if (latest?.load === "loaded") {
      commitValues(date, latest.emoji, latest.words);
    } else {
      loadDate(date, { force: true });
    }
  }, [commitValues, loadDate, mutateDays]);

  const retryDate = useCallback((date: string) => {
    mutateDays(current => {
      const value = current[date];
      if (!value) return current;
      const queuedSave: QueuedSave | undefined = value.queuedSave ?? (hasUserIntent(value) ? {
        emoji: value.emoji,
        words: value.words,
        emojiEdited: Boolean(value.emojiEdited),
        wordsEdited: Boolean(value.wordsEdited),
        pendingPreset: value.pendingPreset,
      } : undefined);
      return { ...current, [date]: { ...value, queuedSave } };
    });
    loadDate(date, { force: true });
  }, [loadDate, mutateDays]);

  const retryRead = useCallback(() => {
    const day = syncDay();
    loadDate(day, { force: true });
  }, [loadDate, syncDay]);

  const editWords = useCallback((words: string) => {
    const nowDay = localDateKey();
    const prevDraft = daysRef.current[today];
    const targetDay = nowDay !== today && (!prevDraft || !dirty(prevDraft)) ? syncDay() : today;
    mutateDays(current => {
      const value = current[targetDay] ?? emptyDraft();
      return {
        ...current,
        [targetDay]: {
          ...value,
          words,
          wordsEdited: value.load !== "loaded" ? true : value.wordsEdited,
          message: "",
        },
      };
    });
    if (daysRef.current[targetDay]?.load === "idle") {
      loadDate(targetDay);
    }
  }, [loadDate, mutateDays, syncDay, today]);

  const onFocus = useCallback(() => {
    syncDay();
  }, [syncDay]);

  const queueBlurCommit = useCallback((date: string) => {
    const draft = daysRef.current[date];
    if (!draft) return;
    if (draft.load === "loaded") {
      commitValues(date, draft.emoji, draft.words);
      return;
    }
    if (draft.wordsEdited || draft.emojiEdited || draft.pendingPreset) {
      mutateDays(current => {
        const value = current[date];
        if (!value) return current;
        return {
          ...current,
          [date]: {
            ...value,
            queuedSave: {
              emoji: value.emoji,
              words: value.words,
              emojiEdited: Boolean(value.emojiEdited),
              wordsEdited: Boolean(value.wordsEdited),
              pendingPreset: value.pendingPreset,
            },
          },
        };
      });
      if (draft.load === "idle") loadDate(date);
    }
  }, [commitValues, loadDate, mutateDays]);

  const onBlur = useCallback(() => {
    const nowDay = localDateKey();
    if (nowDay !== today) {
      const nextDraft = daysRef.current[nowDay];
      syncDay();
      if (nextDraft && (nextDraft.load === "loaded" ? dirty(nextDraft) : hasUserIntent(nextDraft))) {
        queueBlurCommit(nowDay);
      }
      return;
    }
    queueBlurCommit(today);
  }, [queueBlurCommit, syncDay, today]);

  const chooseEmoji = useCallback((emoji: string) => {
    const day = syncDay();
    mutateDays(current => {
      const value = current[day] ?? emptyDraft();
      if (value.load === "loaded") {
        return { ...current, [day]: { ...value, emoji, pendingPreset: undefined, message: "" } };
      }
      return {
        ...current,
        [day]: {
          ...value,
          emoji,
          emojiEdited: true,
          pendingPreset: undefined,
          queuedSave: {
            emoji,
            words: value.words,
            emojiEdited: true,
            wordsEdited: Boolean(value.wordsEdited),
          },
          message: "",
        },
      };
    });
    const latest = daysRef.current[day];
    if (latest?.load === "loaded") {
      commitValues(day, latest.emoji, latest.words);
    } else if (latest?.load === "idle") {
      loadDate(day);
    }
  }, [commitValues, loadDate, mutateDays, syncDay]);

  const choosePreset = useCallback((preset: Value, presetEmojis: ReadonlySet<string>) => {
    const day = syncDay();
    mutateDays(current => {
      const value = current[day] ?? emptyDraft();
      if (value.load === "loaded") {
        const emoji = value.emoji && !presetEmojis.has(value.emoji) ? value.emoji : preset.emoji;
        return {
          ...current,
          [day]: {
            ...value,
            emoji,
            words: preset.words,
            pendingPreset: undefined,
            message: "",
          },
        };
      }
      const emojiLocked = Boolean(value.emojiEdited);
      const keepSessionCustom = Boolean(emojiLocked && value.emoji && !presetEmojis.has(value.emoji));
      const emoji = keepSessionCustom ? value.emoji : preset.emoji;
      const pendingPreset = emojiLocked ? undefined : { emoji: preset.emoji, presetEmojis };
      return {
        ...current,
        [day]: {
          ...value,
          emoji,
          words: preset.words,
          wordsEdited: true,
          emojiEdited: emojiLocked,
          pendingPreset,
          queuedSave: {
            emoji,
            words: preset.words,
            emojiEdited: emojiLocked,
            wordsEdited: true,
            pendingPreset,
          },
          message: "",
        },
      };
    });
    const latest = daysRef.current[day];
    if (latest?.load === "loaded") {
      commitValues(day, latest.emoji, latest.words);
    } else if (latest?.load === "idle") {
      loadDate(day);
    }
  }, [commitValues, loadDate, mutateDays, syncDay]);

  const status = days[today] ?? blank;
  const previous = Object.entries(days)
    .filter(([date, draft]) => date !== today && (Boolean(draft.pending) || dirty(draft)))
    .sort(([a], [b]) => a.localeCompare(b));

  return {
    today,
    status,
    previous,
    save,
    retryDate,
    retryRead,
    failedRead: status.load === "error",
    hasPendingLocalEdits: status.load === "error" && hasUserIntent(status),
    hasQueuedLocalSave: status.load === "error" && Boolean(status.queuedSave),
    savingStatus: Object.values(days).some(draft => Boolean(draft.pending)),
    statusDirty: dirty(status) || previous.length > 0,
    editWords,
    onFocus,
    onBlur,
    chooseEmoji,
    choosePreset,
  };
}
