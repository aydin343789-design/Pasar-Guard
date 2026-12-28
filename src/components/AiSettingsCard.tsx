import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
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

  useEffect(() => {
    let cancelled = false;
    void listFreeModels().then((list) => { if (!cancelled) setModels(list); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const test = async () => {
    setBusy(true);
    setMessage('در حال آزمایش…');
    const reply = await askAi(settings, [{ role: 'user', content: 'سلام! در یک جملهٔ کوتاه فارسی خودت را معرفی کن.' }]);
    setMessage(reply.ok ? `✅ ${reply.text}${reply.model ? ` (${reply.model})` : ''}` : `❌ ${reply.error}`);
    setBusy(false);
  };

  return (
    <div className="rounded-2xl border p-3 flex flex-col gap-2" style={{ borderColor: 'var(--tg-border)' }}>
      <b className="text-sm inline-flex items-center gap-1.5"><Sparkles size={15} style={{ color: 'var(--tg-accent)' }} /> دستیار هوشمند (OpenRouter)</b>
      <input
        type="password"
        value={settings.aiApiKey || ''}
        onChange={(e) => onUpdateSettings({ aiApiKey: e.target.value.trim() })}
        placeholder="sk-or-v1-…"
        dir="ltr"
        autoComplete="off"
        aria-label="کلید API OpenRouter"
        className="w-full px-3 py-2 rounded-xl border outline-none text-xs"
        style={fieldStyle}
      />
      <select
        value={model}
        onChange={(e) => onUpdateSettings({ aiModel: e.target.value })}
        aria-label="مدل هوش مصنوعی"
        dir="ltr"
        className="w-full px-3 py-2 rounded-xl border outline-none text-xs"
        style={fieldStyle}
      >
        <option value={DEFAULT_AI_MODEL}>openrouter/free — انتخاب خودکار مدل رایگان</option>
        {model !== DEFAULT_AI_MODEL && !models.some((m) => m.id === model) && <option value={model}>{model}</option>}
        {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
        <span>
          <b className="block">پاسخ خودکار به پیام‌های ربات‌ها</b>
          <small style={{ color: 'var(--tg-text-muted)' }}>پیام‌های تازهٔ ربات تلگرام/بله/روبیکا را هوش مصنوعی پاسخ می‌دهد (با علامت 🤖).</small>
        </span>
        <input type="checkbox" checked={Boolean(settings.aiBotAutoReply)} onChange={(e) => onUpdateSettings({ aiBotAutoReply: e.target.checked })} />
      </label>
      <button type="button" disabled={busy || !settings.aiApiKey} onClick={() => void test()}
        className="self-start px-3 py-2 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50"
        style={{ backgroundColor: 'var(--tg-accent)' }}>آزمایش کلید</button>
      {message && <p className="text-[11px] leading-relaxed" role="status" style={{ color: 'var(--tg-text-secondary)' }}>{message}</p>}
      <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--tg-text-muted)' }}>
        کلید فقط در vault رمزگذاری‌شدهٔ همین دستگاه می‌ماند و داخل APK یا GitHub قرار نمی‌گیرد. سقف رایگان OpenRouter حدود ۵۰ درخواست در روز است.
      </p>
    </div>
  );
}
