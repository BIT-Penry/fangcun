export const RESULT_CACHE_KEY = "fangcun:dictionary:result-cache";
export const MAX_CACHED_RESULTS = 30;

export function readResultCache(): Map<string, string> {
  try {
    const raw = window.localStorage.getItem(RESULT_CACHE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Map();
    const entries = parsed.filter(
      (item): item is [string, string] =>
        Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "string",
    );
    return new Map(entries.slice(0, MAX_CACHED_RESULTS));
  } catch {
    return new Map();
  }
}

export function writeResultCache(cache: Map<string, string>) {
  try {
    const serialized = Array.from(cache.entries()).slice(0, MAX_CACHED_RESULTS);
    window.localStorage.setItem(RESULT_CACHE_KEY, JSON.stringify(serialized));
  } catch { /* localStorage is optional */ }
}

export function splitPhonetics(text: string) {
  const match = /^(?:\*\*)?音标(?:\*\*)?[：:]\s*(.+?)(?:\*\*)?\s*$/m.exec(text);
  if (!match || match.index === undefined) return { phonetics: "", body: text };
  const body = `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`.replace(/^\s*\n/, "").trimStart();
  return { phonetics: match[1].trim(), body };
}

export function speakTerm(value: string) {
  const clean = value.trim();
  if (!clean || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = /[\u4e00-\u9fff]/.test(clean) ? "zh-CN" : "en-US";
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
  } catch { /* speechSynthesis is optional */ }
}
