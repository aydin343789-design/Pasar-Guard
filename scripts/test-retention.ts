import { KEEP_MESSAGES, keepRecentMessages, purgeReadPrivateMessages } from '../src/core/retention';
import type { ChatMessage } from '../src/core/types';

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  console.log(`PASS: ${label}`);
}

function message(id: string, patch: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    chatId: 'dm-test',
    senderId: 'peer',
    senderName: 'peer',
    outgoing: false,
    text: id,
    timestamp: Number(id.replace(/\D/g, '') || 1),
    status: 'delivered',
    transport: 'mesh',
    ...patch,
  };
}

const queued = message('queued', { outgoing: true, status: 'queued', proof: { envelopeId: 'e1', mailboxTag: 'm1', wirePacket: 'opaque' } as ChatMessage['proof'] });
const relayed = message('relayed', { outgoing: true, status: 'relayed', proof: { envelopeId: 'e2', mailboxTag: 'm2', wirePacket: 'opaque' } as ChatMessage['proof'] });
const delivered = message('delivered', { outgoing: true, status: 'delivered', proof: { envelopeId: 'e3', mailboxTag: 'm3', wirePacket: 'opaque' } as ChatMessage['proof'] });
const incoming = message('incoming');
const purged = purgeReadPrivateMessages([incoming, delivered, queued, relayed]);
assert(purged.kept.map((item) => item.id).join(',') === 'queued,relayed', 'read DM keeps only unresolved queued/relayed outbox entries');
assert(purged.removed.length === 2 && purged.removed.some((item) => item.id === 'incoming') && purged.removed.some((item) => item.id === 'delivered'), 'read incoming and delivered outgoing messages are removed');

const posts = Array.from({ length: 13 }, (_, index) => message(`post-${index}`, { chatId: 'channel', timestamp: index }));
const keptPosts = keepRecentMessages(posts, 'channel');
assert(keptPosts.length === KEEP_MESSAGES, 'channel history is capped at ten messages');
assert(keptPosts.map((item) => item.id).join(',') === 'post-3,post-4,post-5,post-6,post-7,post-8,post-9,post-10,post-11,post-12', 'oldest channel posts are evicted first');

console.log('ALL RETENTION CONTRACT CHECKS PASSED');
