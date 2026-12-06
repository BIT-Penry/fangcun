import { useEffect, useRef, useState } from "react";
import { Minus, Plus, X } from "lucide-react";

export function TranslationImageViewer({ src, onClose }: { src: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState(100);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal(); close.current?.focus();
    return () => { element?.close(); previous?.focus(); };
  }, []);
  return <dialog ref={dialog} className="translation-image-viewer" aria-label="核对原始截图" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><strong>核对原始截图</strong><div>
      <button aria-label="缩小截图" disabled={zoom === 100} onClick={() => setZoom((value) => value - 50)}><Minus size={17} /></button>
      <span aria-live="polite">{zoom}%</span>
      <button aria-label="放大截图" disabled={zoom === 300} onClick={() => setZoom((value) => value + 50)}><Plus size={17} /></button>
      <button ref={close} aria-label="关闭截图预览" onClick={onClose}><X size={19} /></button>
    </div></header>
    <div className={`translation-image-canvas zoom-${zoom}`}><img src={src} alt="原始截图，可放大核对文字与公式" /></div>
    <p>放大仅用于核对，不会重新发送图片或调用 API。</p>
  </dialog>;
}
