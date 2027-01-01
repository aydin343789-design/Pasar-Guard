import type { Chat } from './types';

/**
 * Built-in profile pictures for the app's own bot chats.
 * Files live in public/images/bots/. If one fails to load, <Avatar> falls
 * back to the chat's fallbackAvatarUrl, then to the coloured initials.
 */
const BOT_PLATFORM_AVATARS: Record<NonNullable<Chat['botPlatform']>, string> = {
  telegram: '/images/bots/telegram.svg',
  rubika: '/images/bots/rubika.svg',
  bale: '/images/bots/bale.svg',
};

export const AI_ASSISTANT_AVATAR = '/images/bots/ai-assistant.png';
export const HELP_GUIDE_AVATAR = '/images/bots/help-guide.svg';

type AvatarChat = Pick<Chat, 'avatarUrl' | 'botPlatform' | 'aiAssistant' | 'helpAgent'>;

/** Bundled picture for a bot / AI assistant chat, if it has one. */
export function builtInChatAvatar(chat: AvatarChat): string | undefined {
  if (chat.helpAgent) return HELP_GUIDE_AVATAR;
  if (chat.aiAssistant) return AI_ASSISTANT_AVATAR;
  if (chat.botPlatform) return BOT_PLATFORM_AVATARS[chat.botPlatform];
  return undefined;
}

/** Picture to show for a chat: its own avatar first, then the bundled bot picture. */
export function chatAvatarSrc(chat: AvatarChat): string | undefined {
  return chat.avatarUrl || builtInChatAvatar(chat);
}
