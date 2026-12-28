/**
 * Message retention: every chat keeps only its newest messages, so chats never
 * fill the device storage. "Saved messages" (the user's own notes) is exempt.
 */
import type { ChatKind, ChatMessage, GerehAppState } from './types';

export const KEEP_MESSAGES = 10;

/** Unsent outgoing messages stay until they leave the outbox, so nothing queued is lost. */
export function stillSending(message: ChatMessage, kind?: ChatKind) {
  return message.outgoing && Boolean(message.proof)
    && (message.status === 'queued' || (kind === 'direct' && message.status === 'relayed'));
}

/**
 * Removes a read private-chat history while preserving only unresolved outbox
 * entries. The caller must verify that the chat is direct and has no unread
 * messages; this pure helper keeps that destructive policy easy to test.
 */
export function purgeReadPrivateMessages(list: ChatMessage[]): { kept: ChatMessage[]; removed: ChatMessage[] } {
  const kept = list.filter((message) => stillSending(message, 'direct'));
  const keptIds = new Set(kept.map((message) => message.id));
  return { kept, removed: list.filter((message) => !keptIds.has(message.id)) };
}

export function keepRecentMessages(list: ChatMessage[], kind?: ChatKind): ChatMessage[] {
  if (list.length <= KEEP_MESSAGES || kind === 'saved') return list;
  // The relay sends channel backlogs newest-first, so channel posts are ranked by date.
  const ordered = kind === 'channel' ? [...list].sort((a, b) => a.timestamp - b.timestamp) : list;
  const cut = ordered.length - KEEP_MESSAGES;
  const pending = ordered.slice(0, cut).filter((message) => stillSending(message, kind)).slice(-KEEP_MESSAGES);
  if (pending.length === cut) return list;
  return [...pending, ...ordered.slice(cut)];
}

/** Returns the same object when nothing has to be removed. */
export function trimMessages(state: GerehAppState): { state: GerehAppState; removed: ChatMessage[] } {
  const kinds = new Map(state.chats.map((chat) => [chat.id, chat.kind]));
  const removed: ChatMessage[] = [];
  let messages: GerehAppState['messages'] | null = null;
  for (const [chatId, list] of Object.entries(state.messages || {})) {
    const kept = keepRecentMessages(list, kinds.get(chatId));
    if (kept === list) continue;
    const ids = new Set(kept.map((m) => m.id));
    removed.push(...list.filter((m) => !ids.has(m.id)));
    messages = messages || { ...state.messages };
    messages[chatId] = kept;
  }
  if (!messages) return { state, removed };
  // The unread badge never counts more than the messages that are kept.
  const chats = state.chats.map((chat) => {
    const kept = messages![chat.id];
    return kept && chat.unreadCount > kept.length ? { ...chat, unreadCount: kept.length } : chat;
  });
  return { state: { ...state, chats, messages }, removed };
}

/** Large local files of removed messages that no remaining message still uses. */
export function orphanedAssetIds(removed: ChatMessage[], state: GerehAppState): string[] {
  const used = new Set<string>();
  for (const list of Object.values(state.messages || {})) {
    for (const message of list) {
      if (message.media?.transfer) used.add(message.media.transfer.id);
      for (const media of message.album || []) if (media.transfer) used.add(media.transfer.id);
    }
  }
  const ids = new Set<string>();
  for (const message of removed) {
    for (const media of [message.media, ...(message.album || [])]) {
      if (media?.transfer && !used.has(media.transfer.id)) ids.add(media.transfer.id);
    }
  }
  return [...ids];
}
