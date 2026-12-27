/** Pasargad AI assistant through OpenRouter (free models by default). */
import { resolveCloud } from './cloud';
import { nativeBridge, smartFetch } from './native';
import { KEEP_MESSAGES } from './retention';
import type { AppSettings, Chat, ChatMessage, GerehAppState } from './types';
import { bytesToHex, randomBytes } from './encoding';

export const DEFAULT_AI_MODEL = 'openrouter/free';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';
export const DEFAULT_PAASTA_MODEL = 'paasta/deepseek-v4-flash:free';
export type AiProvider = 'auto' | 'paasta' | 'openrouter' | 'groq';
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

async function requestOpenRouter(settings: AppSettings, key: string, model: string, messages: AiMessage[]): Promise<AiReply> {
  const body = JSON.stringify({ model, messages, max_tokens: 1500 });
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  const targets: Array<{ url: string; headers: Record<string, string>; timeoutMs: number }> = [
    { url: 'https://openrouter.ai/api/v1/chat/completions', headers: { ...headers, 'HTTP-Referer': 'https://pasargad.app', 'X-Title': 'Pasargad' }, timeoutMs: 12_000 },
  ];
  const native = Boolean(nativeBridge());
  if (!native && typeof window !== 'undefined') targets.push({ url: `${window.location.origin}/api/v1/ai/chat`, headers, timeoutMs: 45_000 });
  const relay = resolveCloud(settings).url;
  if (relay) targets.push({ url: `${relay}/api/v1/ai/chat`, headers, timeoutMs: 45_000 });

  let lastError = 'ارتباط با OpenRouter برقرار نشد.';
  for (const target of targets) {
    try {
      const response = await smartFetch(target.url, { method: 'POST', headers: target.headers, body, credentials: 'omit', timeoutMs: target.timeoutMs });
      const data = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string } }>; model?: string; error?: { message?: string } | string } | null;
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (response.ok && text) return { ok: true, text, model: data?.model };
      const detail = typeof data?.error === 'string' ? data.error : data?.error?.message || '';
      if (data && response.status !== 404) {
        if (![403, 408, 429, 500, 502, 503, 504].includes(response.status)) return { ok: false, error: describeError(response.status, detail) };
        lastError = describeError(response.status, detail);
      }
    } catch {
      // Continue through the configured OpenRouter routes.
    }
  }
  return { ok: false, error: lastError };
}

async function requestPaasta(settings: AppSettings, model: string, messages: AiMessage[]): Promise<AiReply> {
  const relay = resolveCloud(settings).url;
  if (!relay) return { ok: false, error: 'نشانی Cloudflare Worker در تنظیمات پاسارگاد وارد نشده است.' };
  try {
    const response = await smartFetch(`${relay}/api/v1/ai/paasta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, max_tokens: 1500 }),
      credentials: 'omit',
      timeoutMs: 65_000,
    });
    const data = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string } }>; model?: string; error?: { message?: string } | string } | null;
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (response.ok && text) return { ok: true, text, model: data?.model || model };
    const detail = typeof data?.error === 'string' ? data.error : data?.error?.message || '';
    if (response.status === 503 || detail === 'paasta_not_configured') return { ok: false, error: 'کلید Paasta هنوز در Cloudflare Worker تنظیم نشده است (PAASTA_API_KEY).' };
    if (response.status === 429) return { ok: false, error: 'سهمیه یا ظرفیت رایگان Paasta موقتاً پر شده است؛ بعداً دوباره تلاش کنید.' };
    return { ok: false, error: detail || `خطای Paasta (${response.status}).` };
  } catch {
    return { ok: false, error: 'ارتباط با درگاه Paasta از طریق Cloudflare برقرار نشد.' };
  }
}

async function requestGroq(key: string, model: string, messages: AiMessage[]): Promise<AiReply> {
  if (messages.some((message) => Array.isArray(message.content))) {
    return { ok: false, error: 'مدل پیش‌فرض Groq در این تنظیم از ورودی تصویر پشتیبانی نمی‌کند؛ برای گفتگو با عکس، OpenRouter را انتخاب کنید.' };
  }
  try {
    const response = await smartFetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, max_completion_tokens: 1500 }),
      credentials: 'omit',
      timeoutMs: 30_000,
    });
    const data = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string } }>; model?: string; error?: { message?: string } | string } | null;
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (response.ok && text) return { ok: true, text, model: data?.model || model };
    const detail = typeof data?.error === 'string' ? data.error : data?.error?.message || '';
    if (response.status === 401) return { ok: false, error: 'کلید API گروک نامعتبر است؛ کلید را در تنظیمات بررسی کنید.' };
    if (response.status === 429) return { ok: false, error: 'سقف درخواست رایگان Groq فعلاً پر شده است؛ کمی بعد دوباره تلاش کنید.' };
    return { ok: false, error: detail || `خطای Groq (${response.status}).` };
  } catch {
    return { ok: false, error: 'اتصال به Groq برقرار نشد؛ اینترنت یا محدودیت شبکه را بررسی کنید.' };
  }
}

export async function askAi(settings: AppSettings, messages: AiMessage[]): Promise<AiReply> {
  const openRouterKey = (settings.aiApiKey || '').trim();
  const groqKey = (settings.aiGroqApiKey || '').trim();
  const provider = settings.aiProvider || 'auto';
  const candidates: Array<'paasta' | 'openrouter' | 'groq'> = provider === 'paasta'
    ? ['paasta']
    : provider === 'openrouter'
      ? ['openrouter']
      : provider === 'groq'
        ? ['groq']
        : ['paasta', ...(openRouterKey ? ['openrouter' as const] : []), ...(groqKey ? ['groq' as const] : [])];

  if (provider === 'paasta' && !resolveCloud(settings).url) return { ok: false, error: 'ابتدا نشانی Cloudflare Worker را در تنظیمات وارد کنید.' };
  if (provider === 'openrouter' && !openRouterKey) return { ok: false, error: 'ابتدا کلید OpenRouter را در تنظیمات → ربات‌ها وارد کنید.' };
  if (provider === 'groq' && !groqKey) return { ok: false, error: 'ابتدا کلید Groq را در تنظیمات → ربات‌ها وارد کنید.' };
  if (!candidates.length) return { ok: false, error: 'ارائه‌دهنده هوش مصنوعی در دسترس نیست؛ تنظیمات Worker و کلیدهای سرویس را بررسی کنید.' };

  let lastError = 'ارتباط با سرویس هوش مصنوعی برقرار نشد.';
  for (const candidate of candidates) {
    const reply = candidate === 'paasta'
      ? await requestPaasta(settings, settings.aiPaastaModel || DEFAULT_PAASTA_MODEL, messages)
      : candidate === 'openrouter'
        ? await requestOpenRouter(settings, openRouterKey, settings.aiModel || DEFAULT_AI_MODEL, messages)
        : await requestGroq(groqKey, DEFAULT_GROQ_MODEL, messages);
    if (reply.ok) return reply;
    lastError = `${candidate === 'paasta' ? 'Paasta' : candidate === 'openrouter' ? 'OpenRouter' : 'Groq'}: ${reply.error || 'خطای نامشخص'}`;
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
