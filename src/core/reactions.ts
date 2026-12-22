/**
 * Likes and emoji reactions in every chat. In private and group chats a like is
 * sent to the other side as an ordinary end-to-end encrypted message whose signed
 * id names the target message (older app versions simply show the emoji).
 */
import { bytesToHex, randomBytes } from './encoding';
import type { ChatMessage } from './types';

const PREFIX = 'pgreact~';
export const LIKE = '❤️';

export function reactionMsgId(targetId: string, remove: boolean) {
  return `${PREFIX}${remove ? 'r' : 'a'}~${targetId}~${bytesToHex(randomBytes(4))}`;
}

export function parseReaction(msgId: string, emoji: string) {
  if (!msgId.startsWith(PREFIX) || !emoji || emoji.length > 16) return null;
  const [, action, ...rest] = msgId.split('~');
  rest.pop(); // random suffix
  const targetId = rest.join('~');
  if (!targetId || (action !== 'a' && action !== 'r')) return null;
  return { targetId, emoji, remove: action === 'r' };
}

export function setReaction(list: ChatMessage[], targetId: string, emoji: string, userId: string, remove: boolean): ChatMessage[] {
  return list.map((message) => {
    if (message.id !== targetId) return message;
    const reactions = { ...(message.reactions || {}) };
    const users = (reactions[emoji] || []).filter((id) => id !== userId);
    if (!remove) users.push(userId);
    if (users.length) reactions[emoji] = users;
    else delete reactions[emoji];
    return { ...message, reactions };
  });
}

/** Refreshed channel posts must not lose the reader's likes. */
export function keepReactions(fresh: ChatMessage[], previous: ChatMessage[]): ChatMessage[] {
  const known = new Map(previous.filter((m) => m.reactions).map((m) => [m.id, m.reactions]));
  return known.size ? fresh.map((m) => (known.has(m.id) ? { ...m, reactions: known.get(m.id) } : m)) : fresh;
}
