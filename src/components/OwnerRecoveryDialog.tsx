import React from 'react';
import { Check, Copy, KeyRound, ShieldCheck, X } from 'lucide-react';
import type { LocalIdentity } from '../core/types';
import { nativeBridge } from '../core/native';
import { isOwner } from '../core/moderation';
import { cloudLoadOwnerRecovery, cloudSaveOwnerRecovery } from '../core/cloud';
import {
  createOwnerRecoveryCode,
  decryptOwnerIdentity,
  encryptOwnerIdentity,
  ownerRecoveryLookup,
} from '../core/ownerRecovery';

export function OwnerRecoveryDialog({
  open,
  identity,
  cloudUrl,
  onClose,
  onRestore,
}: {
  open: boolean;
  identity?: LocalIdentity | null;
  cloudUrl: string;
  onClose: () => void;
  onRestore: (identity: LocalIdentity) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [messageTone, setMessageTone] = React.useState<'success' | 'error' | 'info'>('info');
  const [recoveryCode, setRecoveryCode] = React.useState('');
  const [inputCode, setInputCode] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const owner = isOwner(identity, null);

  React.useEffect(() => {
    if (!open) {
      setBusy(false);
      setMessage('');
      setMessageTone('info');
      setRecoveryCode('');
      setInputCode('');
      setCopied(false);
    }
  }, [open]);

  if (!open) return null;

  const createBackup = async () => {
    if (!identity || !owner || busy) return;
    setBusy(true);
    setMessageTone('info');
    setMessage('ابتدا قفل گوشی را برای تأیید هویت تأیید کنید…');
    try {
      const bridge = nativeBridge();
      if (!bridge) throw new Error('ساخت پشتیبان مالک فقط در نسخهٔ اندروید پاسارگاد با قفل امن دستگاه امکان‌پذیر است.');
      const authResult = await bridge.authenticateOwnerAction();
      if (!authResult?.authenticated) throw new Error('تأیید قفل گوشی انجام نشد.');
      setMessage('قفل گوشی تأیید شد؛ در حال رمزنگاری و ذخیرهٔ پشتیبان…');
      const code = createOwnerRecoveryCode();
      const bundle = encryptOwnerIdentity(identity, code);
      const stored = await cloudSaveOwnerRecovery(cloudUrl, identity, ownerRecoveryLookup(code), bundle);
      if (!stored) throw new Error('ذخیره در رلهٔ ابری انجام نشد. اتصال اینترنت و Worker را بررسی کنید.');
      setRecoveryCode(code);
      setMessageTone('success');
      setMessage('ثبت پشتیبان موفق بود؛ کد بازیابی ساخته و روی رله ذخیره شد. کد را خارج از گوشی نگه دارید.');
    } catch (error) {
      setMessageTone('error');
      setMessage(error instanceof Error ? error.message : 'ساخت پشتیبان انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (busy) return;
    if (identity && !window.confirm('هویت فعلی و داده‌های محلی این نصب با هویت اصلی مالک جایگزین می‌شود. گفتگوها و اطلاعات محلی این نصب حفظ نخواهند شد. ادامه می‌دهید؟')) return;
    setBusy(true);
    setMessageTone('info');
    setMessage('در حال دریافت پشتیبان رمزنگاری‌شده…');
    try {
      const code = inputCode.trim().replace(/\s+/g, '');
      const bundle = await cloudLoadOwnerRecovery(cloudUrl, ownerRecoveryLookup(code));
      if (!bundle) throw new Error('پشتیبان پیدا نشد. کد را بررسی کنید و اتصال اینترنت را فعال کنید.');
      const recovered = decryptOwnerIdentity(bundle, code);
      onRestore(recovered);
      setInputCode('');
      setMessageTone('success');
      setMessage('بازیابی هویت مالک با موفقیت انجام شد. لینک اصلی مالک دوباره فعال است. این پنجره را می‌توانید ببندید.');
    } catch (error) {
      setMessageTone('error');
      setMessage(error instanceof Error ? error.message : 'بازیابی انجام نشد؛ کد یا پشتیبان معتبر نیست.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCode);
      setCopied(true);
    } catch {
      setMessageTone('error');
      setMessage('کپی خودکار ممکن نیست؛ کد را به‌صورت دستی انتخاب و ذخیره کنید.');
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--tg-overlay)' }} onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="owner-recovery-title" dir="rtl"
        className="w-full max-w-md rounded-3xl border shadow-2xl p-5 space-y-4"
        style={{ backgroundColor: 'var(--tg-modal-bg)', borderColor: 'var(--tg-border)' }}
        onClick={(event) => event.stopPropagation()}>
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-sm"><ShieldCheck size={19} style={{ color: 'var(--tg-accent)' }} /><span id="owner-recovery-title">ورود مالک / بازیابی هویت</span></div>
          <button type="button" onClick={() => { if (!busy) onClose(); }} className="p-2 rounded-full hover:bg-[var(--tg-bg-hover)]" aria-label="بستن"><X size={18} /></button>
        </header>

        {owner && !recoveryCode && (
          <div className="rounded-2xl p-3 space-y-2" style={{ backgroundColor: 'var(--tg-accent-soft)' }}>
            <b className="flex items-center gap-2"><KeyRound size={15} /> پشتیبان‌گیری از هویت مالک</b>
            <p className="leading-6">پیش از حذف یا تعویض گوشی، یک کد بازیابی بسازید. کلیدهای خصوصی با این کد روی دستگاه رمزنگاری می‌شوند؛ Worker فقط نسخهٔ رمزنگاری‌شده را نگه می‌دارد.</p>
            <button type="button" disabled={busy} onClick={() => void createBackup()}
              className="w-full rounded-xl py-2.5 font-bold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--tg-accent)' }}>{busy ? 'در حال ذخیره…' : 'ساخت کد بازیابی و پشتیبان'}</button>
          </div>
        )}

        {recoveryCode && (
          <div className="rounded-2xl border p-3 space-y-2" style={{ borderColor: 'var(--tg-green)' }}>
            <b className="text-sm">کد بازیابی مالک</b>
            <div className="flex gap-2 items-center">
              <code dir="ltr" className="flex-1 select-all break-all text-sm font-bold">{recoveryCode}</code>
              <button type="button" onClick={() => void copyCode()} className="p-2 rounded-lg" aria-label="کپی کد">{copied ? <Check size={17} /> : <Copy size={17} />}</button>
            </div>
            <p className="text-[11px] leading-6" style={{ color: 'var(--tg-danger)' }}>این کد فقط همین بار نمایش داده می‌شود. آن را در جای امن خارج از گوشی ذخیره کن. بدون این کد، بازیابی ممکن نیست.</p>
          </div>
        )}

        <div className="space-y-2">
          <b className="text-sm">بازیابی با کد</b>
          <input value={inputCode} onChange={(event) => { setInputCode(event.currentTarget.value.replace(/\s+/g, '')); setMessage(''); setMessageTone('info'); }}
            dir="ltr" autoComplete="off" spellCheck={false} maxLength={32} placeholder="کد ۳۲ نویسه‌ای بازیابی"
            className="w-full rounded-xl border px-3 py-3 outline-none"
            style={{ backgroundColor: 'var(--tg-bg)', borderColor: 'var(--tg-border)', color: 'var(--tg-text)' }} />
          <button type="button" disabled={busy || inputCode.length !== 32 || !/^[A-Za-z0-9_-]{32}$/.test(inputCode)} onClick={() => void restore()}
            className="w-full rounded-xl py-2.5 font-bold border disabled:opacity-50"
            style={{ borderColor: 'var(--tg-accent)', color: 'var(--tg-accent)' }}>{busy ? 'در حال بازیابی…' : 'بازیابی هویت اصلی مالک'}</button>
        </div>

        {message && <p role="status" aria-live="polite" className="text-xs leading-6 rounded-xl px-3 py-2" style={{ color: messageTone === 'success' ? 'var(--tg-green)' : messageTone === 'error' ? 'var(--tg-danger)' : 'var(--tg-text-secondary)', backgroundColor: messageTone === 'success' ? 'var(--tg-green-soft)' : messageTone === 'error' ? 'var(--tg-danger-soft)' : 'var(--tg-search-bg)' }}>{message}</p>}
        <p className="text-[10px] leading-5" style={{ color: 'var(--tg-text-secondary)' }}>این بازیابی هویت رمزنگاری‌شده و لینک اصلی مالک را برمی‌گرداند؛ تاریخچهٔ گفتگوها و فایل‌های محلی که با حذف برنامه پاک شده‌اند از این پشتیبان بازنمی‌گردند.</p>
      </section>
    </div>
  );
}
