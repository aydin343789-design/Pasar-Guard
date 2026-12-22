/** Announces every newly received message, regardless of relay, Telegram, or mesh transport. */
import { useEffect, useRef, type RefObject } from 'react';
import { playMessageSound, showSystemNotification } from './notifications';
import type { ChatMessage, GerehAppState } from './types';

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

  useEffect(() => {
    if (!enabled || !state?.identity) return;
    if (!seen.current || owner.current !== state.identity.id) {
      owner.current = state.identity.id;
      // Existing history is not new. Messages arriving after this snapshot are announced,
      // including delayed inbox messages delivered after the device reconnects.
      seen.current = new Set(
        Object.entries(state.messages).flatMap(([chatId, list]) =>
          list.map((message) => `${chatId}:${message.id}`)
        ),
      );
      return;
    }

    const known = seen.current;
    const fresh: Array<{ chatId: string; chatTitle: string; chatKind: string; muted: boolean; message: ChatMessage }> = [];

    for (const [chatId, list] of Object.entries(state.messages)) {
      const chat = state.chats.find((item) => item.id === chatId);
      if (!chat) continue;
      for (const message of list) {
        const key = `${chatId}:${message.id}`;
        if (known.has(key)) continue;
        known.add(key);
        if (message.outgoing || message.isSystem) continue;
        if (
          message.id.startsWith('bot-welcome') ||
          message.id.startsWith('bot-reply-') ||
          message.id.startsWith('ai-welcome')
        ) continue;
        fresh.push({
          chatId,
          chatTitle: chat.title,
          chatKind: chat.kind,
          muted: Boolean(chat.muted),
          message,
        });
      }
    }

    if (!fresh.length || state.settings.notifications === false) return;

    for (const item of fresh) {
      if (item.muted) continue;
      const eventId = `msg:${item.chatId}:${item.message.id}`;
      const body = state.settings.notificationPreview
        ? `${item.chatKind === 'group' || item.chatKind === 'channel' ? `${item.message.senderName}: ` : ''}${preview(item.message)}`
        : 'پیام جدید دریافت شد';

      // Always attempt a real OS notification, even while Pasargad is in the foreground.
      // The event id is claimed inside showSystemNotification to prevent cross-transport duplicates.
      const shouldShowSystem = state.settings.systemNotifications !== false;
      if (shouldShowSystem) {
        void showSystemNotification(
          state.settings.notificationPreview ? item.chatTitle : 'پاسارگاد',
          body,
          { tag: eventId, onClickChat: item.chatId, eventId },
        ).then((shown) => {
          if (!shown && !appHidden.current && activeChatId.current !== item.chatId) {
            playMessageSound();
          }
        });
      } else if (!appHidden.current && activeChatId.current !== item.chatId) {
        playMessageSound();
      }
    }
  }, [state?.messages, state?.chats, state?.identity?.id, state?.settings?.notifications, state?.settings?.notificationPreview, state?.settings?.systemNotifications, enabled, activeChatId, appHidden]);
}
