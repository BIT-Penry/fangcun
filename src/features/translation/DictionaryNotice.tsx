import { useEffect, useState } from "react";
import { CheckCircle2, X } from "lucide-react";

export function DictionaryNotice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (hovered || focused) return;
    const timer = window.setTimeout(onDismiss, 6000);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss, hovered, focused]);
  return <div className="dictionary-notice" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    <CheckCircle2 size={19} aria-hidden="true" />
    <span role="status">{message}</span>
    <button aria-label="关闭提示" onClick={onDismiss}><X size={16} /></button>
  </div>;
}
