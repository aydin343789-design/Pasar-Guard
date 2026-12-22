/** Pasargad AI assistant through OpenRouter (free models by default). */
import { resolveCloud } from './cloud';
import { nativeBridge, smartFetch } from './native';
import { KEEP_MESSAGES } from './retention';
import type { AppSettings, Chat, ChatMessage, GerehAppState } from './types';
import { bytesToHex, randomBytes } from './encoding';

export const DEFAULT_AI_MODEL = 'openrouter/free';
export const AI_CHAT_ID = 'ai-assistant';
const HISTORY = 16;
const SYSTEM_PROMPT = 'تو دستیار هوشمند پیام‌رسان پاسارگاد هستی. به زبان کاربر (معمولاً فارسی) دقیق، مفید و مختصر پاسخ بده. اگر چیزی را نمی‌دانی صادقانه بگو.';

export interface AiReply { ok: boolean; text?: string; model?: string; error?: string }
type AiPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export interface AiMessage { role: 'system' | 'user' | 'assistant'; content: string | AiPart[] }

export function buildAiMessages(history: ChatMessage[]): AiMessage[] {
  const recent = history.filter((m) => !m.isSystem && !m.id.startsWith('ai-welcome') && !m.id.startsWith('ai-error') && !m.id.startsWith('bot-welcome') && !m.id.startsWith('bot-reply-')).slice(-HISTORY);
  const messages: AiMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  recent.forEach((message, index) => {
    const role = message.outgoing ? 'user' : 'assistant';
    const media = message.media;
    const isLast = index === recent.length - 1;
    const text = message.text || (media ? `[${media.name}]` : '');
    if (isLast && role === 'user' && media?.dataUrl && media.mimeType.startsWith('image/') && media.sizeBytes < 4 * 1024 * 1024) {
      messages.push({ role, content: [{ type: 'text', text: message.text || 'این تصویر را توضیح بده.' }, { type: 'image_url', image_url: { url: media.dataUrl } }] });
    } else if (text) {
      messages.push({ role, content: text.slice(0, 6000) });
    }
  });
  return messages;
}

function describeError(status: number, detail: string) {
  if (status === 401) return 'کلید API OpenRouter نامعتبر است. آن را در تنظیمات → ربات‌ها بررسی کنید.';
  if (status === 402) return 'اعتبار حساب OpenRouter کافی نیست؛ مدل رایگان (openrouter/free) را انتخاب کنید.';
  if (status === 429) return 'سقف استفادهٔ رایگان OpenRouter پر شده است (۲۰ درخواست در دقیقه و ۵۰ در روز). کمی بعد دوباره تلاش کنید.';
  if (status === 403) return `OpenRouter دسترسی را رد کرد${detail ? `: ${detail}` : ''}. در صورت محدودیت منطقه‌ای، VPN لازم است.`;
  return detail || `خطای سرویس هوش مصنوعی (${status}).`;
}

export async function askAi(settings: AppSettings, messages: AiMessage[]): Promise<AiReply> {
  const key = (settings.aiApiKey || '').trim();
  const native = Boolean(nativeBridge());
  if (!key && native) return { ok: false, error: 'ابتدا کلید API OpenRouter را در تنظیمات → ربات‌ها → دستیار هوشمند وارد کنید.' };
  const body = JSON.stringify({ model: settings.aiModel || DEFAULT_AI_MODEL, messages, max_tokens: 1500 });
  const auth: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
  const headers = { 'Content-Type': 'application/json', ...auth };
  const targets: Array<{ url: string; headers: Record<string, string>; timeoutMs: number }> = [];
  if (key) targets.push({ url: 'https://openrouter.ai/api/v1/chat/completions', headers: { ...headers, 'HTTP-Referer': 'https://pasargad.app', 'X-Title': 'Pasargad' }, timeoutMs: 12_000 });
  // Fallbacks when openrouter.ai is filtered (or, on the web, the server holds OPENROUTER_API_KEY).
  if (!native && typeof window !== 'undefined') targets.push({ url: `${window.location.origin}/api/v1/ai/chat`, headers, timeoutMs: 45_000 });
  const relay = resolveCloud(settings).url;
  if (relay && key) targets.push({ url: `${relay}/api/v1/ai/chat`, headers, timeoutMs: 45_000 });

  let lastError = 'ارتباط با سرویس هوش مصنوعی برقرار نشد. اینترنت را بررسی کنید.';
  for (const target of targets) {
    try {
      const response = await smartFetch(target.url, { method: 'POST', headers: target.headers, body, credentials: 'omit', timeoutMs: target.timeoutMs });
      const data = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string } }>; model?: string; error?: { message?: string } | string } | null;
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (response.ok && text) return { ok: true, text, model: data?.model };
      const detail = typeof data?.error === 'string' ? data.error : data?.error?.message || '';
      // A direct OpenRouter 403 may be a regional/network restriction, not a bad key.
      // Keep trying the configured Pasargad relay before reporting the failure.
      if (data && response.status !== 404) {
        if (![403, 408, 429, 500, 502, 503, 504].includes(response.status)) {
          return { ok: false, error: describeError(response.status, detail) };
        }
        lastError = describeError(response.status, detail);
      }
    } catch {
      // Unreachable: try the next path.
    }
  }
  return { ok: false, error: lastError };
}

export async function listFreeModels(): Promise<Array<{ id: string; name: string }>> {
  const response = await smartFetch('https://openrouter.ai/api/v1/models', { timeoutMs: 15_000 });
  const data = await response.json() as { data?: Array<{ id: string; name?: string }> };
  return (data.data || []).filter((m) => m.id.endsWith(':free')).map((m) => ({ id: m.id, name: m.name || m.id }));
}

export function aiMessage(text: string, outgoing: boolean, prefix = outgoing ? 'ai-out' : 'ai-reply'): ChatMessage {
  return {
    id: `${prefix}-${Date.now()}-${bytesToHex(randomBytes(4))}`,
    chatId: AI_CHAT_ID,
    senderId: outgoing ? 'me' : AI_CHAT_ID,
    senderName: outgoing ? 'شما' : 'دستیار هوشمند',
    outgoing,
    text,
    timestamp: Date.now(),
    status: 'delivered',
    transport: 'manual',
  };
}

export function ensureAiChat(state: GerehAppState): GerehAppState {
  if (state.removedChatIds?.includes(AI_CHAT_ID) || state.chats.some((c) => c.id === AI_CHAT_ID)) return state;
  const chat: Chat = {
    id: AI_CHAT_ID,
    kind: 'direct',
    title: 'دستیار هوشمند',
    subtitle: 'OpenRouter · مدل‌های رایگان',
    description: 'گفتگو با هوش مصنوعی',
    avatarColor: 'linear-gradient(135deg,#7c5cff,#2bb3c0)',
    aiAssistant: true,
    unreadCount: 0,
    lastMessageAt: Date.now() - 60_000,
  };
  const welcome: ChatMessage = {
    ...aiMessage('سلام! من دستیار هوشمند پاسارگاد هستم. کلید API خود را در «تنظیمات → ربات‌ها» وارد کنید و هر سؤالی دارید بپرسید (متن یا عکس).', false, 'ai-welcome'),
    timestamp: Date.now() - 60_000,
  };
  return { ...state, chats: [...state.chats, chat], messages: { ...state.messages, [AI_CHAT_ID]: [welcome] } };
}

export function appendChatMessage(state: GerehAppState, chatId: string, message: ChatMessage, viewing: boolean): GerehAppState {
  if (!state.chats.some((c) => c.id === chatId)) return state;
  return {
    ...state,
    messages: { ...state.messages, [chatId]: [...(state.messages[chatId] || []), message].slice(-KEEP_MESSAGES) },
    chats: state.chats.map((c) => (c.id === chatId
      ? { ...c, lastMessageAt: message.timestamp, unreadCount: viewing || message.outgoing ? 0 : c.unreadCount + 1 }
      : c)),
  };
}

/** Prompt for answering a bot's incoming message on the owner's behalf. */
export function buildAutoReply(text: string, sender?: string): AiMessage[] {
  return [
    { role: 'system', content: `${SYSTEM_PROMPT} تو از طرف صاحب ربات به پیام‌های ربات پاسخ می‌دهی؛ کوتاه و مؤدب باش و وعده‌ای از طرف او نده.` },
    { role: 'user', content: `${sender ? `${sender}: ` : ''}${text}`.slice(0, 4000) },
  ];
}
