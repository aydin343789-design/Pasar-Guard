/**
 * «راهنمای پاسارگاد»: an offline help chat answered entirely on the device.
 *
 * No network, no AI service and no worker: the user's question is normalized, tokenized
 * and scored against the built-in knowledge base (helpKnowledge.ts). When nothing matches
 * well enough, the reply points to the management (admin) chat through an in-app join link.
 */
import { bytesToHex, randomBytes } from './encoding';
import { HELP_ENTRIES, type HelpEntry } from './helpKnowledge';
import type { Chat, ChatMessage, GerehAppState } from './types';

export const HELP_CHAT_ID = 'help-guide';
export const HELP_CHAT_TITLE = 'راهنمای پاسارگاد';
/**
 * Pasargad join link of the management chat, used when the guide has no answer.
 * https://localhost is the app's own origin on Android, so the chat opens it in-app.
 */
export const HELP_ADMIN_LINK = 'https://localhost/?j=uvnqhq3r';

/** Chips shown above the composer of the help chat. */
export const HELP_SUGGESTIONS: string[] = [
  'چطور مخاطب اضافه کنم؟',
  'بدون اینترنت چطور پیام بدهم؟',
  'کانال تلگرام را چطور اضافه کنم؟',
  'چطور کانال بسازم؟',
  'شبکهٔ مش چیست؟',
  'گوشی دوم چیست و چطور برگردم؟',
  'پشتیبان‌گیری و قفل برنامه',
];

const MIN_SCORE = 4;
const RELATED_LIMIT = 3;

// ---------------------------------------------------------------------------
// Text normalization
// ---------------------------------------------------------------------------

const CHAR_MAP: Record<string, string> = {
  'ي': 'ی', 'ى': 'ی', 'ئ': 'ی', 'ك': 'ک', 'ة': 'ه', 'ۀ': 'ه', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ؤ': 'و',
};

/** Lowercase, unify Arabic/Persian letters, drop diacritics, ASCII digits, spaces for ZWNJ and punctuation. */
export function normalizeHelpText(input: string): string {
  let text = (input || '').toLowerCase();
  text = text.replace(/[يىئكةۀأإآٱؤ]/g, (ch) => CHAR_MAP[ch] || ch);
  text = text.replace(/[\u064B-\u065F\u0670\u0640]/g, ''); // harakat, superscript alef, tatweel
  text = text.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  text = text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  text = text.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' '); // ZWNJ, ZWJ, direction marks
  text = text.replace(/[^\p{L}\p{N}]+/gu, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

const STOP_WORDS = new Set([
  'از', 'به', 'با', 'در', 'را', 'رو', 'که', 'و', 'یا', 'این', 'ان', 'اون', 'هم', 'تا', 'بر', 'برای', 'واسه', 'من', 'تو', 'ما', 'شما',
  'چطور', 'چطوری', 'چگونه', 'چجوری', 'چجور', 'چی', 'چیه', 'چه', 'چرا', 'کجا', 'کجاست', 'کدوم', 'کدام', 'ایا', 'است', 'هست', 'هستش',
  'میشه', 'می', 'نمی', 'باید', 'بکنم', 'کنم', 'کنیم', 'کرد', 'کردن', 'کنه', 'بشه', 'شد', 'شده', 'میخوام', 'میخواهم', 'خواهم', 'لطفا',
  'یک', 'یه', 'هر', 'همه', 'خیلی', 'الان', 'اینجا', 'بدم', 'بدهم', 'دارم', 'داره', 'ها', 'های', 'ی', 'هایم', 'هایت', 'هایش', 'هامو', 'هاتون',
  'باز', 'خوبی', 'خوبید', 'چخبر', 'خبر',
  'how', 'to', 'the', 'a', 'an', 'is', 'do', 'i', 'can', 'what', 'my', 'in', 'on', 'of', 'chetor', 'chejori', 'chi', 'kojast', 'mikham',
]);

const SUFFIXES = ['هایی', 'های', 'ها', 'ترین', 'تر', 'یی', 'ای', 'ی'];

/** Light Persian stemming: plural and adjective suffixes, the verb prefixes می/نمی. */
export function stemHelpToken(token: string): string {
  let word = token;
  if (/^[\u0600-\u06FF]+$/.test(word)) {
    if (word.length > 4 && word.startsWith('نمی')) word = word.slice(3);
    else if (word.length > 3 && word.startsWith('می')) word = word.slice(2);
    for (const suffix of SUFFIXES) {
      const min = suffix === 'ی' ? 4 : 2;
      if (word.length - suffix.length >= min && word.endsWith(suffix)) {
        word = word.slice(0, -suffix.length);
        break;
      }
    }
  }
  return word;
}

export function tokenizeHelp(input: string): string[] {
  return normalizeHelpText(input)
    .split(' ')
    .filter((token) => token && !STOP_WORDS.has(token))
    .map(stemHelpToken)
    .filter((token) => token.length > 1 || /\d/.test(token));
}

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

interface IndexedEntry {
  entry: HelpEntry;
  phrases: string[]; // normalized title + keywords
  keywordTokens: Set<string>;
  titleTokens: Set<string>;
  answerTokens: Set<string>;
}

let indexCache: { entries: IndexedEntry[]; idf: Map<string, number> } | null = null;

function buildIndex() {
  if (indexCache) return indexCache;
  const entries: IndexedEntry[] = HELP_ENTRIES.map((entry) => ({
    entry,
    phrases: [entry.title, ...entry.keywords].map(normalizeHelpText).filter((p) => p.length > 1),
    keywordTokens: new Set(entry.keywords.flatMap(tokenizeHelp)),
    titleTokens: new Set(tokenizeHelp(entry.title)),
    answerTokens: new Set(tokenizeHelp(entry.answer)),
  }));
  const df = new Map<string, number>();
  for (const item of entries) {
    const seen = new Set([...item.keywordTokens, ...item.titleTokens]);
    for (const token of seen) df.set(token, (df.get(token) || 0) + 1);
  }
  const idf = new Map<string, number>();
  for (const [token, count] of df) idf.set(token, Math.log(1 + entries.length / count));
  indexCache = { entries, idf };
  return indexCache;
}

function containsPhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  return ` ${haystack} `.includes(` ${phrase} `) || (phrase.length >= 5 && haystack.includes(phrase));
}

export interface HelpMatch {
  entry: HelpEntry;
  score: number;
}

/** Ranks knowledge-base entries for a question, best first. */
export function searchHelp(question: string): HelpMatch[] {
  const { entries, idf } = buildIndex();
  const normalized = normalizeHelpText(question);
  const tokens = [...new Set(tokenizeHelp(question))];
  if (!normalized) return [];
  const maxIdf = Math.log(1 + entries.length);
  const matches: HelpMatch[] = entries.map((item) => {
    let score = 0;
    for (const phrase of item.phrases) {
      if (containsPhrase(normalized, phrase)) score += 2 + 1.5 * phrase.split(' ').length;
    }
    if (normalized === normalizeHelpText(item.entry.title)) score += 10;
    for (const token of tokens) {
      const weight = idf.get(token) ?? maxIdf;
      if (item.keywordTokens.has(token)) score += 2 * weight;
      else if (item.titleTokens.has(token)) score += 1.5 * weight;
      else if (item.answerTokens.has(token)) score += 0.4 * weight;
      else if (token.length >= 4) {
        const partial = [...item.keywordTokens, ...item.titleTokens].some((k) => k.length >= 4 && (k.startsWith(token) || token.startsWith(k)));
        if (partial) score += 0.8 * weight;
      }
    }
    return { entry: item.entry, score };
  });
  return matches.filter((m) => m.score > 0).sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

const GREETING = /^(سلام|درود|سلام علیکم|علیک|وقت بخیر|روز بخیر|صبح بخیر|عصر بخیر|شب بخیر|خسته نباشید|hi|hello|hey|salam|dorood)( .*)?$/;
const THANKS = /(مرسی|ممنون|ممنونم|متشکر|تشکر|سپاس|دمت گرم|دستت درد نکنه|عالی بود|merci|mersi|mamnoon|mamnun|thanks|thank you|thx)/;

const FALLBACK =
  'متأسفم، پاسخ دقیق این سؤال را ندارم 🙏\nلطفاً سؤال خود را از بخش مدیریت بپرسید:\n' + HELP_ADMIN_LINK;

function entryById(id: string): HelpEntry | undefined {
  return HELP_ENTRIES.find((entry) => entry.id === id);
}

function relatedTitles(best: HelpEntry, ranked: HelpMatch[]): string[] {
  const titles: string[] = [];
  for (const id of best.related || []) {
    const entry = entryById(id);
    if (entry && entry.id !== best.id && !titles.includes(entry.title)) titles.push(entry.title);
  }
  for (const match of ranked.slice(1)) {
    if (titles.length >= RELATED_LIMIT) break;
    if (match.score >= MIN_SCORE && !titles.includes(match.entry.title)) titles.push(match.entry.title);
  }
  return titles.slice(0, RELATED_LIMIT);
}

function formatAnswer(best: HelpEntry, ranked: HelpMatch[]): string {
  const related = relatedTitles(best, ranked);
  const parts = [`📘 ${best.title}`, best.answer];
  if (related.length) parts.push(`مطالب مرتبط:\n${related.map((title) => `• ${title}`).join('\n')}\n(برای دیدن هر کدام، عنوانش را بفرستید.)`);
  return parts.join('\n\n');
}

/** Complete offline reply to one user message. */
export function answerHelpQuestion(question: string): string {
  const normalized = normalizeHelpText(question);
  if (!normalized) {
    return 'سؤالتان را با چند کلمه بنویسید تا راهنمایی کنم، یا روی یکی از سؤال‌های پیشنهادی بزنید 🌱';
  }
  const ranked = searchHelp(question);
  const best = ranked[0];
  const confident = Boolean(best && best.score >= MIN_SCORE);
  const content = tokenizeHelp(question).filter((token) => !GREETING.test(token) && !THANKS.test(token));

  if (THANKS.test(normalized) && (!confident || content.length <= 1)) {
    return 'خواهش می‌کنم 🌷 خوشحالم که کمک کردم. اگر سؤال دیگری دارید، بپرسید.';
  }
  if (GREETING.test(normalized) && (!confident || content.length <= 1)) {
    return 'سلام، خوش آمدید 🌷\nمن راهنمای آفلاین پاسارگاد هستم. سؤالتان دربارهٔ کار با برنامه را بنویسید؛ مثلاً «چطور مخاطب اضافه کنم؟» یا «بدون اینترنت چطور پیام بدهم؟»';
  }
  if (!confident) {
    const maybe = ranked.filter((m) => m.score >= MIN_SCORE / 2).slice(0, 2).map((m) => `• ${m.entry.title}`);
    return maybe.length ? `${FALLBACK}\n\nشاید این مطالب هم کمک کند:\n${maybe.join('\n')}` : FALLBACK;
  }
  return formatAnswer(best.entry, ranked);
}

/** A short, natural "typing" pause before the local answer appears. */
export function helpTypingDelay(answer: string): number {
  return Math.min(1400, 450 + answer.length * 2);
}

// ---------------------------------------------------------------------------
// Chat plumbing
// ---------------------------------------------------------------------------

export function helpMessage(text: string, outgoing: boolean, prefix = outgoing ? 'help-out' : 'help-reply'): ChatMessage {
  return {
    id: `${prefix}-${Date.now()}-${bytesToHex(randomBytes(4))}`,
    chatId: HELP_CHAT_ID,
    senderId: outgoing ? 'me' : HELP_CHAT_ID,
    senderName: outgoing ? 'شما' : HELP_CHAT_TITLE,
    outgoing,
    text,
    timestamp: Date.now(),
    status: 'delivered',
    transport: 'manual',
  };
}

const WELCOME_TEXT =
  'سلام! من «راهنمای پاسارگاد» هستم 🌱\n' +
  'هر سؤالی دربارهٔ کار با برنامه دارید بپرسید؛ کاملاً آفلاین جواب می‌دهم و به اینترنت، هوش مصنوعی یا سرور نیازی ندارم.\n\n' +
  'مثلاً بپرسید:\n' +
  '• چطور مخاطب اضافه کنم؟\n' +
  '• بدون اینترنت چطور پیام بدهم؟\n' +
  '• کانال تلگرام را چطور اضافه کنم؟\n\n' +
  'یا روی سؤال‌های پیشنهادی پایین صفحه بزنید.';

/** Adds the help chat once (new and existing users); respects a user who removed it. */
export function ensureHelpChat(state: GerehAppState): GerehAppState {
  if (state.removedChatIds?.includes(HELP_CHAT_ID) || state.chats.some((c) => c.id === HELP_CHAT_ID)) return state;
  const now = Date.now();
  const chat: Chat = {
    id: HELP_CHAT_ID,
    kind: 'direct',
    title: HELP_CHAT_TITLE,
    subtitle: 'راهنمای آفلاین',
    description: 'پاسخ به سؤال‌های کار با برنامه، کاملاً آفلاین و روی همین گوشی',
    avatarColor: 'linear-gradient(135deg,#0f9b8e,#3390ec)',
    helpAgent: true,
    unreadCount: 1,
    lastMessageAt: now,
  };
  const welcome: ChatMessage = { ...helpMessage(WELCOME_TEXT, false, 'help-welcome'), timestamp: now };
  return { ...state, chats: [...state.chats, chat], messages: { ...state.messages, [HELP_CHAT_ID]: [welcome] } };
}
