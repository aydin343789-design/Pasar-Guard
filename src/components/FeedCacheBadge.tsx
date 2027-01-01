import React from 'react';
import { formatDateLabelFa, formatTimeFa } from '../core/encoding';
import { useFeedChannelRecord } from '../core/useFeedCache';

/**
 * Small note under an imported Telegram channel's title: shows that the posts come from the
 * offline cache (and from when), or that they were shared by a nearby phone.
 */
export const FeedCacheBadge: React.FC<{ channelId: string; online: boolean }> = ({ channelId, online }) => {
  const record = useFeedChannelRecord(channelId);
  if (!record) return null;
  const fromMesh = record.origin === 'mesh';
  if (online && !fromMesh) return null;
  const when = `${formatDateLabelFa(record.fetchedAt)} ${formatTimeFa(record.fetchedAt)}`;
  const label = fromMesh
    ? `${record.verified ? 'از گوشی یک مخاطب نزدیک' : 'از شبکهٔ نزدیک · تأییدنشده'} · ${when}`
    : `آفلاین · ذخیره‌شده ${when}`;
  return (
    <span
      className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium max-w-full truncate"
      style={{
        backgroundColor: fromMesh && !record.verified ? 'var(--tg-warn-soft)' : 'var(--tg-accent-soft)',
        color: fromMesh && !record.verified ? 'var(--tg-warn)' : 'var(--tg-accent)',
      }}
      title={fromMesh
        ? 'این پست‌ها را یک گوشی نزدیک بدون اینترنت فرستاده است؛ منبع آن‌ها قابل تأیید نیست.'
        : 'اینترنت در دسترس نیست؛ آخرین نسخهٔ ذخیره‌شدهٔ این کانال نمایش داده می‌شود.'}
    >
      {label}
    </span>
  );
};
