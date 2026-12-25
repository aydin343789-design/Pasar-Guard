import { useEffect, useState } from 'react';
import { KeyRound, Sparkles, Trash2 } from 'lucide-react';
import { askAi, DEFAULT_AI_MODEL, DEFAULT_GROQ_MODEL, DEFAULT_PAASTA_MODEL, listFreeModels } from '../core/ai';
import type { AppSettings } from '../core/types';

const fieldStyle = { backgroundColor: 'var(--tg-search-bg)', borderColor: 'var(--tg-border)', color: 'var(--tg-text)' };

export function AiSettingsCard({ settings, onUpdateSettings }: {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}) {
  const [models, setModels] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const model = settings.aiModel || DEFAULT_AI_MODEL;
  const provider = settings.aiProvider || 'auto';
  const hasOpenRouterKey = Boolean(settings.aiApiKey?.trim());
  const hasGroqKey = Boolean(settings.aiGroqApiKey?.trim());
  const canTest = provider === 'paasta' ? Boolean(settings.cloudUrl?.trim()) : provider === 'openrouter' ? hasOpenRouterKey : provider === 'groq' ? hasGroqKey : Boolean(settings.cloudUrl?.trim() || hasOpenRouterKey || hasGroqKey);

  useEffect(() => {
    let cancelled = false;
    void listFreeModels().then((list) => { if (!cancelled) setModels(list); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const test = async () => {
    setBusy(true);
    setMessage(provider === 'auto'
      ? 'در حال آزمایش Paasta و در صورت نیاز سرویس‌های جایگزین…'
      : `در حال آزمایش اتصال ${provider === 'paasta' ? 'Paasta' : provider === 'groq' ? 'Groq' : 'OpenRouter'}…`);
    try {
      const reply = await askAi(settings, [{ role: 'user', content: 'سلام! در یک جملهٔ کوتاه فارسی خودت را معرفی کن.' }]);
      setMessage(reply.ok ? `✅ اتصال برقرار شد: ${reply.text}${reply.model ? ` (${reply.model})` : ''}` : `❌ ${reply.error}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border p-3.5 flex flex-col gap-2.5" style={{ borderColor: 'var(--tg-accent)', backgroundColor: 'var(--tg-code-bg)' }}>
      <div className="flex items-center justify-between gap-2">
        <b className="text-sm inline-flex items-center gap-1.5"><KeyRound size={15} style={{ color: 'var(--tg-accent)' }} /> دستیار هوشمند پاسارگاد</b>
        <span className="text-[10px] font-bold px-2 py-1 rounded-full" style={{ color: canTest ? 'var(--tg-green)' : 'var(--tg-text-secondary)', backgroundColor: canTest ? 'var(--tg-green-soft)' : 'var(--tg-search-bg)' }}>
          {canTest ? 'کلید آمادهٔ آزمایش' : 'نیازمند کلید API'}
        </span>
      </div>
      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--tg-text-secondary)' }}>
        Paasta از طریق Cloudflare Worker و بدون قرار دادن کلید در APK استفاده می‌شود. در حالت خودکار ابتدا Paasta و سپس OpenRouter و Groq امتحان می‌شوند.
      </p>
      <label className="text-xs font-semibold">سرویس هوش مصنوعی</label>
      <select
        value={provider}
        onChange={(e) => { onUpdateSettings({ aiProvider: e.target.value as AppSettings['aiProvider'] }); setMessage(''); }}
        aria-label="سرویس هوش مصنوعی"
        className="w-full px-3 py-2.5 rounded-xl border outline-none text-xs"
        style={fieldStyle}
      >
        <option value="auto">خودکار — Paasta سپس OpenRouter و Groq</option>
        <option value="paasta">فقط Paasta (از طریق Worker)</option>
        <option value="openrouter">فقط OpenRouter</option>
        <option value="groq">فقط Groq</option>
      </select>

      {provider === 'paasta' && (
        <div className="flex flex-col gap-1.5 rounded-xl border p-2.5" style={{ borderColor: 'var(--tg-border)' }}>
          <b className="text-xs">مدل رایگان Paasta</b>
          <select value={settings.aiPaastaModel || DEFAULT_PAASTA_MODEL}
            onChange={(e) => onUpdateSettings({ aiPaastaModel: e.target.value })}
            aria-label="مدل Paasta" dir="ltr"
            className="w-full px-3 py-2 rounded-xl border outline-none text-xs" style={fieldStyle}>
            <option value="paasta/deepseek-v4-flash:free">paasta/deepseek-v4-flash:free</option>
            <option value="paasta/qwen3.5-9b:free">paasta/qwen3.5-9b:free</option>
            <option value="paasta/qwen3.8-27b:free">paasta/qwen3.8-27b:free</option>
            <option value="paasta/gemma-4-31b:free">paasta/gemma-4-31b:free</option>
          </select>
          <small style={{ color: 'var(--tg-text-muted)' }}>کلید Paasta فقط در Secret سمت Worker نگه‌داری می‌شود.</small>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <b className="text-xs">کلید OpenRouter</b>
        <span className="text-[10px]" style={{ color: hasOpenRouterKey ? 'var(--tg-green)' : 'var(--tg-text-muted)' }}>{hasOpenRouterKey ? 'ثبت شده' : 'ثبت نشده'}</span>
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          value={settings.aiApiKey || ''}
          onChange={(e) => { onUpdateSettings({ aiApiKey: e.target.value.trim() }); setMessage(''); }}
          placeholder="کلید OpenRouter؛ sk-or-v1-…"
          dir="ltr"
          autoComplete="new-password"
          spellCheck={false}
          aria-label="کلید API OpenRouter"
          className="min-w-0 flex-1 px-3 py-2.5 rounded-xl border outline-none text-xs"
          style={fieldStyle}
        />
        <button type="button" disabled={!hasOpenRouterKey} onClick={() => { onUpdateSettings({ aiApiKey: '' }); setMessage('کلید OpenRouter از حافظهٔ محلی برنامه پاک شد.'); }}
          className="px-2.5 rounded-xl border cursor-pointer disabled:opacity-40" style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-danger)' }} title="پاک کردن کلید OpenRouter" aria-label="پاک کردن کلید OpenRouter">
          <Trash2 size={15} />
        </button>
      </div>
      {provider !== 'groq' && (
        <select
          value={model}
          onChange={(e) => onUpdateSettings({ aiModel: e.target.value })}
          aria-label="مدل OpenRouter"
          dir="ltr"
          className="w-full px-3 py-2 rounded-xl border outline-none text-xs"
          style={fieldStyle}
        >
          <option value={DEFAULT_AI_MODEL}>openrouter/free — انتخاب خودکار مدل رایگان</option>
          {model !== DEFAULT_AI_MODEL && !models.some((m) => m.id === model) && <option value={model}>{model}</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      )}

      <div className="flex items-center justify-between gap-2">
        <b className="text-xs">کلید Groq</b>
        <span className="text-[10px]" style={{ color: hasGroqKey ? 'var(--tg-green)' : 'var(--tg-text-muted)' }}>{hasGroqKey ? 'ثبت شده' : 'ثبت نشده'}</span>
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          value={settings.aiGroqApiKey || ''}
          onChange={(e) => { onUpdateSettings({ aiGroqApiKey: e.target.value.trim() }); setMessage(''); }}
          placeholder="کلید Groq"
          dir="ltr"
          autoComplete="new-password"
          spellCheck={false}
          aria-label="کلید API Groq"
          className="min-w-0 flex-1 px-3 py-2.5 rounded-xl border outline-none text-xs"
          style={fieldStyle}
        />
        <button type="button" disabled={!hasGroqKey} onClick={() => { onUpdateSettings({ aiGroqApiKey: '' }); setMessage('کلید Groq از حافظهٔ محلی برنامه پاک شد.'); }}
          className="px-2.5 rounded-xl border cursor-pointer disabled:opacity-40" style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-danger)' }} title="پاک کردن کلید Groq" aria-label="پاک کردن کلید Groq">
          <Trash2 size={15} />
        </button>
      </div>
      <p className="text-[10px] leading-relaxed" style={{ color: 'var(--tg-text-muted)' }} dir="ltr">
        Groq model: {DEFAULT_GROQ_MODEL}
      </p>

      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
        <span>
          <b className="block">پاسخ خودکار به پیام‌های ربات‌ها</b>
          <small style={{ color: 'var(--tg-text-muted)' }}>پاسخ به پیام‌های تازهٔ ربات تلگرام، بله و روبیکا با علامت 🤖</small>
        </span>
        <input type="checkbox" checked={Boolean(settings.aiBotAutoReply)} onChange={(e) => onUpdateSettings({ aiBotAutoReply: e.target.checked })} />
      </label>
      <button type="button" disabled={busy || !canTest} onClick={() => void test()}
        className="w-full px-3 py-2.5 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
        style={{ backgroundColor: 'var(--tg-accent)' }}><Sparkles size={14} /> {busy ? 'در حال آزمایش…' : 'ذخیره و آزمایش اتصال'}</button>
      {message && <p className="text-[11px] leading-relaxed" role="status" style={{ color: 'var(--tg-text-secondary)' }}>{message}</p>}
      <div className="rounded-xl p-2.5 text-[10.5px] leading-relaxed" style={{ backgroundColor: 'var(--tg-search-bg)', color: 'var(--tg-text-secondary)' }}>
        کلیدهای OpenRouter و Groq در vault رمزگذاری‌شدهٔ دستگاه نگه‌داری می‌شوند. کلید Paasta باید فقط در GitHub Secret با نام PAASTA_API_KEY ثبت و از طریق Workflow به Cloudflare Worker منتقل شود؛ هرگز آن را داخل APK یا تنظیمات گوشی وارد نکنید.
      </div>
    </section>
  );
}
