import { pickAvatarColor } from './encoding';
import type { ConnectChannel, ConnectPost, ConnectPostsByChannel } from './connect';
import type { Chat, ChatMessage, GerehAppState, MediaAttachment } from './types';

export type { ConnectPostsByChannel } from './connect';

export const CONNECT_SNAPSHOT_KEY = 'pasargad_connect_snapshot_v1';
export const connectChatId = (channelId: string) => `connect-${channelId}`;
const latestPostTime = (messages: ChatMessage[]) => messages.length ? messages[messages.length - 1].timestamp : undefined;

/** Public profile picture of a Telegram channel; no API token or server needed. */
export function telegramAvatarUrl(username: string) {
  return `https://t.me/i/userpic/320/${encodeURIComponent(username)}.jpg`;
}

function mediaLabel(media: ConnectPost['media'][number], post: ConnectPost, index: number) {
  if (media.kind === 'photo') return media.name || `عکس ${index + 1} · ${post.externalId}`;
  if (media.kind === 'video') return media.name || `ویدئو ${index + 1} · ${post.externalId}.mp4`;
  return media.name || `فایل ${index + 1} · ${post.externalId}`;
}

function toMediaAttachment(post: ConnectPost, index: number): MediaAttachment | null {
  const media = post.media[index];
  if (!media?.url || !/^https:\/\//i.test(media.url)) return null;
  const isPhoto = media.kind === 'photo';
  const isVideo = media.kind === 'video';
  return {
    kind: isPhoto ? 'image' : 'file',
    name: mediaLabel(media, post, index),
    mimeType: media.mime || (isPhoto ? 'image/jpeg' : isVideo ? 'video/mp4' : 'application/octet-stream'),
    sizeBytes: media.size || 0,
    chunkCount: 1,
    chunkSize: media.size || 0,
    sha256Hex: '',
    dataUrl: media.url,
    externalUrl: media.url,
  };
}

/** Telegram posts become ordinary read-only channel messages in the main chat list. */
export function connectPostsToMessages(channel: ConnectChannel, posts: ConnectPost[]): ChatMessage[] {
  const result: ChatMessage[] = [];
  const ordered = [...posts].sort((a, b) => a.publishedAt - b.publishedAt);

  for (const post of ordered) {
    const chatId = connectChatId(channel.id);
    const base = {
      chatId,
      senderId: `telegram:${channel.id}`,
      senderName: channel.title || `@${channel.username}`,
      outgoing: false,
      timestamp: post.publishedAt,
      status: 'delivered' as const,
      transport: 'manual' as const,
    };
    const text = post.text || post.caption || '';
    const attachments = post.media
      .map((_, index) => toMediaAttachment(post, index))
      .filter((media): media is MediaAttachment => Boolean(media));
    const queued = post.media
      .filter((_, index) => !toMediaAttachment(post, index))
      .map((media) => media.kind === 'video' ? 'ویدئو' : media.kind === 'photo' ? 'عکس' : 'فایل');
    const queuedNote = queued.length ? `(${queued.join('، ')} در صف دریافت است)` : '';

    if (!attachments.length) {
      result.push({
        ...base,
        id: `connect-post-${post.id}`,
        text: [text, queuedNote || 'رسانهٔ این پست هنوز در صف دریافت است.'].filter(Boolean).join('\n'),
      });
      continue;
    }

    attachments.forEach((media, index) => {
      result.push({
        ...base,
        id: index === 0 ? `connect-post-${post.id}` : `connect-post-${post.id}-media-${index + 1}`,
        text: index === 0 ? [text, queuedNote].filter(Boolean).join('\n') : '',
        media,
      });
    });
  }

  return result;
}

export function connectChannelToChat(channel: ConnectChannel, existing?: Chat, lastMessageAt?: number): Chat {
  return {
    id: connectChatId(channel.id),
    kind: 'channel',
    title: channel.title || `@${channel.username}`,
    subtitle: `@${channel.username}`,
    description: channel.description || existing?.description,
    avatarColor: existing?.avatarColor || pickAvatarColor(connectChatId(channel.id)),
    avatarUrl: channel.avatarUrl || telegramAvatarUrl(channel.username) || existing?.avatarUrl,
    pinned: existing?.pinned,
    muted: existing?.muted,
    unreadCount: existing?.unreadCount || 0,
    lastMessageAt: lastMessageAt || existing?.lastMessageAt || channel.lastSyncAt || Date.now(),
    channelHandle: channel.username,
    channelRole: 'announcement',
    isOwner: false,
    channelSettings: {
      onlyAdminsPost: true,
      slowModeSeconds: 0,
      commentsEnabled: false,
      signatureEnabled: false,
      notifySubscribers: true,
      publicDirectory: false,
    },
    connectChannelId: channel.id,
  };
}

/** Merge server data without ever treating Telegram channels as native signed channels. */
export function mergeConnectSnapshot(
  state: GerehAppState,
  channels: ConnectChannel[],
  postsByChannel: ConnectPostsByChannel,
): GerehAppState {
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));
  const activeConnectIds = new Set(channels.map((channel) => channel.id));
  const messages: GerehAppState['messages'] = { ...state.messages };

  const chats = state.chats
    .filter((chat) => !chat.connectChannelId || activeConnectIds.has(chat.connectChannelId))
    .map((chat) => {
      if (!chat.connectChannelId) return chat;
      const channel = channelById.get(chat.connectChannelId);
      if (!channel) return chat;
      const hasIncomingPosts = Object.prototype.hasOwnProperty.call(postsByChannel, channel.id);
      const incoming = hasIncomingPosts ? connectPostsToMessages(channel, postsByChannel[channel.id] || []) : null;
      if (incoming) messages[chat.id] = incoming;
      return connectChannelToChat(channel, chat, incoming ? latestPostTime(incoming) || chat.lastMessageAt : chat.lastMessageAt);
    });

  const existingConnectIds = new Set(chats.map((chat) => chat.connectChannelId).filter(Boolean));
  for (const channel of channels) {
    if (existingConnectIds.has(channel.id)) continue;
    const id = connectChatId(channel.id);
    const incoming = connectPostsToMessages(channel, postsByChannel[channel.id] || []);
    messages[id] = incoming;
    chats.push(connectChannelToChat(channel, undefined, latestPostTime(incoming) || channel.lastSyncAt));
  }

  for (const key of Object.keys(messages)) {
    if (key.startsWith('connect-') && !channels.some((channel) => connectChatId(channel.id) === key)) {
      delete messages[key];
    }
  }

  return { ...state, chats, messages };
}

/** Channels already present in the vault, used when the public snapshot cache is empty. */
export function channelsFromState(state: GerehAppState): ConnectChannel[] {
  return state.chats
    .filter((chat) => chat.connectChannelId)
    .map((chat) => ({
      id: chat.connectChannelId!,
      username: chat.channelHandle || chat.connectChannelId!,
      title: chat.title,
      description: chat.description,
      status: 'active' as const,
      lastSyncAt: chat.lastMessageAt,
      postCount: (state.messages[chat.id] || []).length,
      avatarUrl: chat.avatarUrl,
    }));
}

/** Add only newly ingested posts, keeping previously imported messages untouched. */
export function mergeConnectPosts(
  state: GerehAppState,
  channel: ConnectChannel,
  posts: ConnectPost[],
): { state: GerehAppState; added: number } {
  const id = connectChatId(channel.id);
  const existing = state.messages[id] || [];
  const seen = new Set(existing.map((message) => message.id));
  const fresh = connectPostsToMessages(channel, posts).filter((message) => !seen.has(message.id));
  const messages = [...existing, ...fresh].sort((a, b) => a.timestamp - b.timestamp);
  const lastMessageAt = messages.length ? messages[messages.length - 1].timestamp : channel.lastSyncAt;
  return {
    added: fresh.length,
    state: {
      ...state,
      messages: { ...state.messages, [id]: messages },
      chats: state.chats.map((chat) => chat.id === id ? connectChannelToChat(channel, chat, lastMessageAt) : chat),
    },
  };
}

export function readConnectSnapshot(): { channels: ConnectChannel[]; posts: ConnectPostsByChannel } | null {
  try {
    const raw = localStorage.getItem(CONNECT_SNAPSHOT_KEY);
    if (!raw) {
      // Migrate channels saved by the previous version; posts are refreshed online.
      const legacy = localStorage.getItem('pasargad_connect_channels_v1');
      if (!legacy) return null;
      const channels = JSON.parse(legacy) as ConnectChannel[];
      return Array.isArray(channels) ? { channels, posts: {} } : null;
    }
    const value = JSON.parse(raw) as { channels?: ConnectChannel[]; posts?: ConnectPostsByChannel };
    if (!Array.isArray(value.channels)) return null;
    return { channels: value.channels, posts: value.posts || {} };
  } catch {
    return null;
  }
}

export function writeConnectSnapshot(channels: ConnectChannel[], posts: ConnectPostsByChannel) {
  try {
    localStorage.setItem(CONNECT_SNAPSHOT_KEY, JSON.stringify({ channels, posts }));
  } catch {
    // The encrypted vault remains the source of truth if public cache storage is full.
  }
}
