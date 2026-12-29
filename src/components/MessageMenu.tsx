import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;
const EDGE = 8;

/** Compact menu that opens to the left of the pointer and always stays fully on screen. */
export function MessageMenu({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const position = () => {
      const { offsetWidth: width, offsetHeight: height } = menu;
      setPlace({
        left: Math.max(EDGE, Math.min(x - width - GAP, window.innerWidth - width - EDGE)),
        top: Math.max(EDGE, Math.min(y, window.innerHeight - height - EDGE)),
      });
    };
    position();
    // The menu grows when more reactions are opened.
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [x, y]);

  useEffect(() => {
    const outside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) closeRef.current(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current(); };
    const close = () => closeRef.current();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('wheel', outside, { passive: true });
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('wheel', outside);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, []);

  return createPortal(
    <div ref={ref} dir="rtl" className="msg-menu" role="menu" aria-label="کارهای پیام"
      onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}>
      {children}
    </div>,
    document.body
  );
}
