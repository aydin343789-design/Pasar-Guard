import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, LoaderCircle, ShieldCheck, X } from 'lucide-react';
import { startDownload, useDownloadState } from '../core/downloads';
import { formatBytesFa } from '../core/encoding';
import type { MediaAttachment } from '../core/types';

interface ImageLightboxProps {
  item: { media: MediaAttachment; caption: string } | null;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({ item, onClose }) => {
  const candidates = item
    ? [item.media.externalUrl, item.media.fallbackUrl, item.media.dataUrl].filter(
        (v, i, a): v is string => Boolean(v) && a.indexOf(v) === i,
      )
    : [];
  const [idx, setIdx] = useState(0);

  useEffect(() => { setIdx(0); }, [item?.media.externalUrl, item?.media.fallbackUrl, item?.media.dataUrl]);

  useEffect(() => {
    if (!item) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [item, onClose]);

  if (!item) return null;
  const src = candidates[idx] || candidates[0] || '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="نمایش تصویر"
      className="fixed inset-0 z-[70] h-[100dvh] w-full max-w-full overflow-hidden bg-black/95 flex flex-col"
      onClick={onClose}
    >
      <div
        className="shrink-0 w-full flex items-center justify-between gap-2 text-white px-3 sm:px-5 py-3"
        style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold truncate">{item.media.name}</div>
          <div className="text-xs text-white/70 inline-flex items-center gap-1.5 tabular-nums">
            <ShieldCheck size={13} className="text-emerald-400" />
            {item.media.sizeBytes > 0 ? formatBytesFa(item.media.sizeBytes) : 'تصویر تلگرام'}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <LightboxDownload media={item.media} src={src} />
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
            aria-label="بستن نمایش تصویر"
          >
            <X size={22} />
          </button>
        </div>
      </div>

      <div
        className="flex-1 min-h-0 w-full overflow-auto flex items-center justify-center p-2 sm:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={src}
          alt={item.media.name}
          referrerPolicy="no-referrer"
          onError={() => { if (idx + 1 < candidates.length) setIdx(idx + 1); }}
          className="block max-w-full max-h-full w-auto h-auto object-contain rounded-xl shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        />
      </div>

      {item.caption && (
        <p
          className="shrink-0 max-h-[28dvh] overflow-y-auto mt-1 px-4 pb-[max(12px,env(safe-area-inset-bottom))] text-sm text-white/95 max-w-2xl mx-auto text-center leading-relaxed whitespace-pre-wrap"
          onClick={(e) => e.stopPropagation()}
        >
          {item.caption}
        </p>
      )}
    </div>
  );
};

/** Saves the picture inside Pasargad (never opens a browser or Telegram). */
function LightboxDownload({ media, src }: { media: MediaAttachment; src: string }) {
  const target = media.dataUrl || media.externalUrl || media.fallbackUrl ? media : { ...media, externalUrl: src };
  const state = useDownloadState(target);
  return (
    <button
      type="button"
      onClick={() => void startDownload(target)}
      className="h-10 min-w-10 px-2 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center gap-1 cursor-pointer text-[11px]"
      aria-label="دانلود تصویر"
    >
      {state.status === 'loading' ? <LoaderCircle size={18} className="spin" /> : state.status === 'done' ? <><CheckCircle2 size={18} /> ذخیره شد</> : <Download size={18} />}
    </button>
  );
}
