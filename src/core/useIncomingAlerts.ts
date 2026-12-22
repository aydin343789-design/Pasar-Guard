/** One place that announces every new incoming message: contacts, groups, bots and the AI chat. */
import { useEffect, useRef, type RefObject } from 'react';
import { claimNotificationEvent, playMessageSound, showSystemNotification } from './notifications';
import type { ChatMessage, GerehAppState } from './types';

const DAY = 24 * 60 * 60 * 1000;

function preview(message: ChatMessage) {
  if (message.text?.trim()) return message.text.trim().slice(0, 160);
  const kind = message.media?.mediaSubtype || message.media?.kind;
  if (kind === 'photo' || kind === 'image') return '📷 عکس';
  if (kind === 'video' || kind === 'roundvideo') return '🎬 ویدئو';
  if (kind === 'voice' || kind === 'audio') return '🎙️ پیام صوتی';
  return message.media ? `📎 ${message.media.name || 'فایل'}` : 'پیام جدید';
}

export function useIncomingAlerts(
  state: GerehAppState | null,
  enabled: boolean,
  activeChatId: RefObject<string | null>,
  appHidden: RefObject<boolean>,
) {
  const seen = useRef<Set<string> | null>(null);
  const owner = useRef<string | null>(null);
  const startedAt = useRef(0);

  useEffect(() => {
    if (!enabled || !state?.identity) return;
    if (!seen.current || owner.current !== state.identity.id) {
      owner.current = state.identity.id;
      seen.current = new Set(Object.values(state.messages).flat().map((m) => m.id));
      startedAt.current = Date.now();
      return;
    }
    const known = seen.current;
    const fresh = new Map<string, ChatMessage[]>();
    for (const [chatId, list] of Object.entries(state.messages)) {
      // Channel history imported on startup is not news; only fresh channel posts are announced.
      const isChannel = state.chats.some((c) => c.id === chatId && c.kind === 'channel');
      for (const message of list) {
        if (known.has(message.id)) continue;
        known.add(message.id);
        if (message.outgoing || message.isSystem) continue;
        if (message.id.startsWith('bot-welcome') || message.id.startsWith('bot-reply-') || message.id.startsWith('ai-welcome')) continue;
        if (message.timestamp < (isChannel ? startedAt.current - 10 * 60_000 : Date.now() - DAY)) continue;
        fresh.set(chatId, [...(fresh.get(chatId) || []), message]);
      }
    }
    if (!fresh.size || state.settings.notifications === false) return;
    const hidden = document.visibilityState === 'hidden' || Boolean(appHidden.current);
    for (const [chatId, list] of fresh) {
      const chat = state.chats.find((c) => c.id === chatId);
      if (!chat || chat.muted || chat.connectChannelId) continue;
      const last = list[list.length - 1];
      if (!claimNotificationEvent(`msg:${last.id}`)) continue;
      if (hidden) {
        if (state.settings.systemNotifications === false) continue;
        const detail = state.settings.notificationPreview
          ? `${chat.kind === 'group' ? `${last.senderName}: ` : ''}${preview(last)}${list.length > 1 ? ` (+${list.length - 1})` : ''}`
          : 'پیام جدید دریافت شد';
        void showSystemNotification(state.settings.notificationPreview ? chat.title : 'پاسارگاد', detail, { tag: chatId, onClickChat: chatId });
      } else if (activeChatId.current !== chatId) {
        playMessageSound();
      }
    }
  }, [state?.messages, state?.identity?.id, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}
