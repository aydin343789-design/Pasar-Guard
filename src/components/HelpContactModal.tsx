import React from 'react';
import { BookOpen, Check, Copy, ExternalLink, MessageCircle, X } from 'lucide-react';
import type { LocalIdentity } from '../core/types';
import { OwnerRecoveryDialog } from './OwnerRecoveryDialog';

const PASARGAD_INVITE = 'https://localhost/?j=uvnqhq3r';
const TELEGRAM_URL = 'https://t.me/AYDIN_SAIDI_PYTHON';

export const HelpContactModal: React.FC<{
  mode: 'help' | 'contact' | null;
  onClose: () => void;
  identity?: LocalIdentity | null;
  cloudUrl: string;
  onRestoreIdentity: (identity: LocalIdentity) => void;
}> = ({ mode, onClose, identity, cloudUrl, onRestoreIdentity }) => {
  const [copied, setCopied] = React.useState('');
  const [ownerRecoveryOpen, setOwnerRecoveryOpen] = React.useState(false);
  const ownerTapRef = React.useRef({ count: 0, lastAt: 0 });
  const handleOwnerTap = () => {
    const now = Date.now();
    if (now - ownerTapRef.current.lastAt > 1100) ownerTapRef.current.count = 0;
    ownerTapRef.current.lastAt = now;
    ownerTapRef.current.count += 1;
    if (ownerTapRef.current.count >= 3) {
      ownerTapRef.current.count = 0;
      setOwnerRecoveryOpen(true);
    }
  };
  if (!mode) return null;
  const copy = async (value: string, key: string) => {
    try { await navigator.clipboard?.writeText(value); setCopied(key); window.setTimeout(() => setCopied(''), 1800); } catch { /* clipboard unavailable */ }
  };
  const open = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--tg-overlay)' }} onClick={onClose}>
      <section className="w-full max-w-xl max-h-[88dvh] flex flex-col overflow-hidden rounded-3xl border shadow-2xl" style={{ backgroundColor: 'var(--tg-modal-bg)', borderColor: 'var(--tg-border)' }} dir="rtl" onClick={(e) => e.stopPropagation()}>
        <header className="shrink-0 px-5 py-4 flex items-center justify-between border-b" style={{ borderColor: 'var(--tg-border)' }}>
          <div className="flex items-center gap-2 font-bold"><span style={{ color: 'var(--tg-accent)' }}>{mode === 'help' ? <BookOpen size={19} /> : <MessageCircle size={19} />}</span>{mode === 'help' ? 'آموزش پاسارگاد' : 'تماس با سازنده'}</div>
          <button type="button" className="p-2 rounded-full cursor-pointer hover:bg-[var(--tg-bg-hover)]" onClick={onClose} aria-label="بستن"><X size={18} /></button>
        </header>
        <div className="flex-1 min-h-0 p-5 overflow-y-auto overscroll-contain tg-scroll space-y-4 text-xs leading-7" data-testid="help-body">
          {mode === 'help' ? <>
            <div className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--tg-accent-soft)', color: 'var(--tg-text)' }}><b>شروع سریع:</b> هویت شما روی همین دستگاه ساخته و در فضای محافظت‌شده نگه‌داری می‌شود. از منوی سه‌خط «پروفایل و لینک دعوت» را باز کنید و لینک یا QR خود را فقط با مخاطب موردنظر به اشتراک بگذارید.</div>
            {[
              ['پاسارگاد چیست؟', 'پاسارگاد یک پیام‌رسان رمزنگاری‌شده برای گفتگو، دریافت کانال‌های عمومی، ارسال رسانه و ارتباط محلی است. وقتی اینترنت در دسترس باشد، پیام از مسیر آنلاین ارسال می‌شود؛ وقتی اینترنت قطع باشد، پیام در صف امن می‌ماند و از مسیر Mesh و دستگاه‌های نزدیک عبور می‌کند.'],
              ['امنیت و اطلاعات ذخیره‌شده', 'متن و رسانهٔ پیام‌ها در مسیر انتقال به‌صورت رمزنگاری‌شده جابه‌جا می‌شوند و رله‌ها نباید محتوای پیام را بخوانند. روی دستگاه، برای کارکرد برنامه اطلاعات گفتگو، مخاطب، صف ارسال، وضعیت تحویل و رسانه‌های انتخاب‌شده نگه‌داری می‌شود و داده‌های حساس در فضای محافظت‌شدهٔ محلی قرار می‌گیرند. اطلاعات اضافی مخاطبان، دفترچه تلفن، موقعیت دقیق، آدرس سخت‌افزاری Bluetooth یا متن پیام در diagnostics ذخیره نمی‌شود. پیام‌های عادی پس از تعیین تکلیف و طبق نگه‌داری برنامه پاک می‌شوند؛ پیام‌های ذخیره‌شده و پشتیبان انتخابی کاربر استثنا هستند.'],
              ['گفتگوها', 'گفتگوی خصوصی، گروه‌ها، کانال‌ها و پیام‌های ذخیره‌شده در این صفحه هستند. با دکمهٔ مداد می‌توانید مخاطب، گروه یا کانال جدید بسازید. برای دیدن آخرین پیام‌ها وارد گفتگوی موردنظر شوید.'],
              ['مخاطبین و لینک دعوت', 'از «مخاطبین / افزودن» کد یا QR را وارد کنید. برای ارتباط مستقیم محلی، Mesh را روشن کنید؛ برای افزودن مخاطب از راه دور، لینک دعوت او را وارد و هویت نمایش‌داده‌شده را بررسی کنید.'],
              ['کانال‌های عمومی تلگرام', 'در بخش «کانال‌های تلگرام» نام کاربری عمومی کانال را وارد یا از فهرست موجود انتخاب کنید و «افزودن به چت» را بزنید. بعد از اضافه‌شدن، پست‌ها و رسانه‌های قابل دریافت در گفتگوی همان کانال نمایش داده می‌شوند.'],
              ['مسیرهای تلگرام و رله', 'برای بررسی اتصال یا انتخاب مسیر دریافت از همین بخش استفاده کنید. لازم نیست تنظیمات پیچیده‌ای انجام دهید؛ یک مسیر در دسترس انتخاب می‌شود و نتیجهٔ اتصال در همان صفحه نمایش داده می‌شود.'],
              ['ربات‌ها', 'در تنظیمات → ربات‌ها، برای تلگرام، روبیکا و بله جداگانه توکن و Chat ID وارد کنید. پاسارگاد بدون سرور واسط مستقیم به API رسمی همان پلتفرم وصل میشود و برای هرکدام یک چت جداگانه در گفتگوها وجود دارد.'],
              ['لایک و واکنش', 'برای پسندیدن هر پیام، دکمهٔ قلب کنار آن را بزنید یا روی پیام دو بار ضربه بزنید. با نگه‌داشتن انگشت روی پیام واکنش‌های دیگر هم نمایش داده می‌شود. در گفتگوی خصوصی و گروه، طرف مقابل هم لایک شما را می‌بیند (نسخهٔ او هم باید به‌روز باشد).'],
              ['دانلود فایل‌ها', 'روی هر فایل، ویدئو یا صدا بزنید تا داخل پاسارگاد دانلود و در پوشهٔ Download/Pasargad ذخیره شود؛ برنامه شما را به برنامهٔ دیگری نمی‌برد.'],
              ['نگه‌داری پیام‌ها', 'برای پر نشدن حافظهٔ گوشی، در هر گفتگو فقط ۱۰ پیام آخر نگه داشته می‌شود و پیام‌های قدیمی‌تر خودکار حذف می‌شوند. «پیام‌های ذخیره‌شده» حذف نمی‌شوند؛ پیام‌های مهم را آنجا بنویسید.'],
              ['اعلان آنلاین و آفلاین', 'مجوز اعلان را بدهید. در حالت آنلاین، اعلان از مسیر Push یا همگام‌سازی دریافت می‌شود؛ در حالت آفلاین، Mesh با شنود کم‌مصرف پیام را دریافت می‌کند، اعلان می‌دهد و دوباره به حالت آماده‌باش کم‌مصرف برمی‌گردد. در تنظیمات، «دریافت دائمی در پس‌زمینه» را روشن کنید.'],
              ['رسانه و حریم خصوصی', 'رسانه‌های خصوصی در فضای محافظت‌شدهٔ محلی نگه‌داری می‌شوند. کلیدها و توکن‌هایی که خودتان وارد می‌کنید به‌صورت مستقیم در متن آموزش یا diagnostics نمایش داده نمی‌شوند.'],
              ['شبکهٔ مش', 'Mesh برای پیدا کردن خودکار دستگاه‌های نزدیک و انتقال رمزنگاری‌شدهٔ پیام، relay چندمرحله‌ای و صف آفلاین استفاده می‌شود. در APK، برای اتصال native نیازی به ساخت یا واردکردن لینک دستی نیست؛ مجوزهای دستگاه‌های نزدیک را تأیید کنید.'],
              ['پشتیبان و قفل', 'در تنظیمات → داده می‌توانید پشتیبان رمزگذاری‌شده بگیرید. رمز vault را فراموش نکنید؛ بازیابی بدون رمز ممکن نیست.'],
            ].map(([title, text]) => <article key={title}><h3 className="font-bold text-sm" style={{ color: 'var(--tg-text)' }}>{title}</h3><p style={{ color: 'var(--tg-text-secondary)' }}>{text}</p></article>)}
          </> : <>
            <div className="flex flex-col items-center gap-3 text-center select-none" onClick={handleOwnerTap} title="تماس با سازنده"><img src="/images/aydin-telegram-qr.png" alt="QR تلگرام آیدین" className="w-52 h-auto rounded-2xl border" style={{ borderColor: 'var(--tg-border)' }} /><b className="text-base">آیدین — سازندهٔ پاسارگاد</b><span dir="ltr" style={{ color: 'var(--tg-text-secondary)' }}>@AYDIN_SAIDI_PYTHON</span></div>
            <ContactRow label="تلگرام سازنده" value={TELEGRAM_URL} copied={copied === 'telegram'} onCopy={() => void copy(TELEGRAM_URL, 'telegram')} onOpen={() => open(TELEGRAM_URL)} />
            <ContactRow label="لینک دعوت پاسارگاد آیدین" value={PASARGAD_INVITE} copied={copied === 'pasargad'} onCopy={() => void copy(PASARGAD_INVITE, 'pasargad')} onOpen={() => open(PASARGAD_INVITE)} />
            <p style={{ color: 'var(--tg-text-secondary)' }}>برای تماس سریع، QR بالا را با دوربین تلگرام اسکن کنید یا روی دکمهٔ بازکردن تلگرام بزنید.</p>
          </>}
        </div>
      </section>
      <OwnerRecoveryDialog open={ownerRecoveryOpen} identity={identity} cloudUrl={cloudUrl} onClose={() => setOwnerRecoveryOpen(false)} onRestore={onRestoreIdentity} />
    </div>
  );
};

function ContactRow({ label, value, copied, onCopy, onOpen }: { label: string; value: string; copied: boolean; onCopy: () => void; onOpen: () => void }) {
  return <div className="p-3 rounded-2xl border space-y-2" style={{ borderColor: 'var(--tg-border)' }}><b>{label}</b><div className="flex gap-2 items-center"><span dir="ltr" className="flex-1 min-w-0 break-all text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>{value}</span><button type="button" className="p-2 rounded-lg cursor-pointer hover:bg-[var(--tg-bg-hover)]" onClick={onCopy} aria-label="کپی">{copied ? <Check size={15} /> : <Copy size={15} />}</button><button type="button" className="p-2 rounded-lg cursor-pointer hover:bg-[var(--tg-bg-hover)]" onClick={onOpen} aria-label="باز کردن"><ExternalLink size={15} /></button></div></div>;
}
