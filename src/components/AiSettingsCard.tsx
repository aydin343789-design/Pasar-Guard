import { useEffect, useState } from 'react';
import { KeyRound, Sparkles, Trash2 } from 'lucide-react';
import { askAi, DEFAULT_AI_MODEL, listFreeModels } from '../core/ai';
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
  const hasKey = Boolean(settings.aiApiKey?.trim());

  useEffect(() => {
    let cancelled = false;
    void listFreeModels().then((list) => { if (!cancelled) setModels(list); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const test = async () => {
    setBusy(true);
    setMessage('در حال آزمایش اتصال مستقیم و مسیر جایگزین پاسارگاد…');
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
        <b className="text-sm inline-flex items-center gap-1.5"><KeyRound size={15} style={{ color: 'var(--tg-accent)' }} /> کلید هوش مصنوعی OpenRouter</b>
        <span className="text-[10px] font-bold px-2 py-1 rounded-full" style={{ color: hasKey ? 'var(--tg-green)' : 'var(--tg-text-secondary)', backgroundColor: hasKey ? 'var(--tg-green-soft)' : 'var(--tg-search-bg)' }}>
          {hasKey ? 'کلید ثبت شده' : 'نیازمند کلید'}
        </span>
      </div>
      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--tg-text-secondary)' }}>
        این کلید برای دستیار هوشمند پاسارگاد استفاده می‌شود. در صورت مسدود بودن اتصال مستقیم، برنامه مسیر رلهٔ Cloudflare پاسارگاد را هم امتحان می‌کند.
      </p>
      <input
        type="password"
        value={settings.aiApiKey || ''}
        onChange={(e) => { onUpdateSettings({ aiApiKey: e.target.value.trim() }); setMessage(''); }}
        placeholder="کلید OpenRouter؛ با sk-or-v1- شروع می‌شود"
        dir="ltr"
        autoComplete="new-password"
        spellCheck={false}
        aria-label="کلید API OpenRouter"
        className="w-full px-3 py-2.5 rounded-xl border outline-none text-xs"
        style={fieldStyle}
      />
      <div className="flex gap-2">
        <select
          value={model}
          onChange={(e) => onUpdateSettings({ aiModel: e.target.value })}
          aria-label="مدل هوش مصنوعی"
          dir="ltr"
          className="min-w-0 flex-1 px-3 py-2 rounded-xl border outline-none text-xs"
          style={fieldStyle}
        >
          <option value={DEFAULT_AI_MODEL}>openrouter/free — انتخاب خودکار مدل رایگان</option>
          {model !== DEFAULT_AI_MODEL && !models.some((m) => m.id === model) && <option value={model}>{model}</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <button type="button" disabled={!hasKey} onClick={() => { onUpdateSettings({ aiApiKey: '' }); setMessage('کلید از حافظهٔ محلی برنامه پاک شد.'); }}
          className="px-2.5 rounded-xl border cursor-pointer disabled:opacity-40" style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-danger)' }} title="پاک کردن کلید" aria-label="پاک کردن کلید OpenRouter">
          <Trash2 size={15} />
        </button>
      </div>
      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
        <span>
          <b className="block">پاسخ خودکار به پیام‌های ربات‌ها</b>
          <small style={{ color: 'var(--tg-text-muted)' }}>پاسخ به پیام‌های تازهٔ ربات تلگرام، بله و روبیکا با علامت 🤖</small>
        </span>
        <input type="checkbox" checked={Boolean(settings.aiBotAutoReply)} onChange={(e) => onUpdateSettings({ aiBotAutoReply: e.target.checked })} />
      </label>
      <button type="button" disabled={busy || !hasKey} onClick={() => void test()}
        className="w-full px-3 py-2.5 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
        style={{ backgroundColor: 'var(--tg-accent)' }}><Sparkles size={14} /> {busy ? 'در حال آزمایش…' : 'ذخیره و آزمایش کلید'}</button>
      {message && <p className="text-[11px] leading-relaxed" role="status" style={{ color: 'var(--tg-text-secondary)' }}>{message}</p>}
      <div className="rounded-xl p-2.5 text-[10.5px] leading-relaxed" style={{ backgroundColor: 'var(--tg-search-bg)', color: 'var(--tg-text-secondary)' }}>
        کلید در vault رمزگذاری‌شدهٔ همین دستگاه نگه‌داری می‌شود و وارد APK یا Git نمی‌شود. برای فعال‌کردن هوش مصنوعی مدیریتی بک‌اند، همین کلید باید جداگانه به‌عنوان Secret در Cloudflare ثبت شود؛ دستورهای Termux در راهنمای مخزن آمده است.
      </div>
    </section>
  );
}
