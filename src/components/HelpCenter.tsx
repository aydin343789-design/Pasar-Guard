import React from 'react';
import { BookOpen, MessageCircle, ShieldCheck, X } from 'lucide-react';
type Props = { open: boolean; onClose: () => void };
const sections = [
['شروع و ساخت حساب','در اجرای اول، نام نمایشی و هویت پاسارگاد را بسازید. لینک یا کد دعوت خود را از «پروفایل و لینک دعوت» کپی کنید و برای مخاطب بفرستید.'],
['گفتگوها و ارسال پیام','از فهرست گفتگوها یک مخاطب را انتخاب کنید. پیام را در کادر پایین بنویسید و دکمه ارسال را بزنید. وضعیت آنلاین/آفلاین و صف ارسال را از منوی اصلی پیگیری کنید.'],
['افزودن مخاطب','از منوی سه‌خط «مخاطبین / افزودن» را انتخاب کنید. لینک کامل یا کد کوتاه دعوت پاسارگاد را وارد کنید؛ برنامه کارت مخاطب را بررسی و اضافه می‌کند.'],
['گروه‌ها','از منوی سه‌خط «گروه جدید» را بزنید، نام و تصویر گروه را تعیین و اعضا را انتخاب کنید. لینک دعوت گروه را برای افراد دیگر بفرستید.'],
['کانال‌ها','از «کانال جدید» یک کانال بسازید. مدیر کانال می‌تواند پست منتشر کند و دسترسی انتشار اعضا را تنظیم کند.'],
['پروفایل و هویت','در بخش پروفایل، کارت هویت و لینک دعوت خود را ببینید و به اشتراک بگذارید. تغییر نام و تصویر، کلید هویت رمزنگاری‌شده را عوض نمی‌کند.'],
['شبکه مش و ارتباط نزدیک','شبکه مش برای کشف و ارتباط محلی دستگاه‌های نزدیک طراحی شده است. در صورت پشتیبانی دستگاه و مجوزهای لازم، حالت نزدیک و کد اتاق مشترک را فعال کنید.'],
['پشتیبان‌گیری و بازیابی','در تنظیمات از اطلاعات پاسارگاد نسخه پشتیبان رمزگذاری‌شده تهیه کنید و رمز آن را جداگانه نگه دارید. کد بازیابی TheFeed جداگانه است و با کلید پاسارگاد تفاوت دارد.'],
['پیام‌رسان TheFeed','TheFeed هویت، شناسه و دفتر مخاطبین مستقل دارد و به حساب تلگرام نیاز ندارد. از منوی سه‌خط وارد پیام‌رسان شوید؛ هویت بسازید یا کد بازیابی را وارد کنید، سپس شناسه مخاطب را اضافه کنید. برای ارسال، حداقل یک سرور پیام‌رسان باید در پروفایل‌های TheFeed پیکربندی و فعال باشد.'],
['امنیت و حریم خصوصی','کد بازیابی و فایل پشتیبان را در اختیار هیچ‌کس نگذارید. مخاطب پاسارگاد و مخاطب TheFeed دو هویت جدا هستند؛ افراد را صرفاً با نام نمایشی شناسایی قطعی نکنید.'],
['تنظیمات و قفل برنامه','از تنظیمات می‌توانید تم، رمز ورود، پشتیبان‌گیری و گزینه‌های ارتباطی را مدیریت کنید. در صورت فعال بودن رمز، برنامه را از منوی سه‌خط قفل کنید.'],
['بخش کورش بزرگ','از نوار بالای برنامه وارد بخش کورش بزرگ شوید تا محتوای آن را ببینید. برای بازگشت، گزینه گفتگوها را انتخاب کنید.']
];
export const HelpCenter: React.FC<Props> = ({open,onClose}) => !open ? null : <div className="fixed inset-0 z-[75] bg-black/55 flex justify-center" dir="rtl">
<section className="w-full max-w-2xl h-full flex flex-col" style={{background:'var(--tg-bg)',color:'var(--tg-text)'}}>
<header className="h-14 shrink-0 flex items-center justify-between px-4 border-b" style={{borderColor:'var(--tg-border)'}}><div className="flex items-center gap-2"><BookOpen size={20}/><b>راهنما و آموزش پاسارگاد</b></div><button onClick={onClose} className="p-2" aria-label="بستن"><X size={20}/></button></header>
<main className="flex-1 overflow-y-auto p-4 space-y-3">
<div className="rounded-2xl p-4 bg-[var(--tg-accent)] text-white"><h2 className="font-bold text-lg">راهنمای استفاده</h2><p className="text-sm leading-7 opacity-90">آموزش امکانات اصلی برنامه و روش کار با بخش‌های مختلف.</p></div>
{sections.map(([title,body],i)=><details key={title} className="rounded-xl border p-3" style={{borderColor:'var(--tg-border)'}} open={i===0}><summary className="font-semibold text-sm cursor-pointer">{title}</summary><p className="text-sm leading-7 opacity-80 mt-2">{body}</p></details>)}
<div className="rounded-2xl border p-4 space-y-3" style={{borderColor:'var(--tg-border)'}}><div className="flex items-center gap-2"><ShieldCheck size={18}/><b>سازنده</b></div><div className="font-bold">Aydin</div>
<p className="text-sm opacity-75">برای پرسش، گزارش مشکل یا پیشنهاد، از راه‌های ارتباطی زیر پیام بفرستید.</p>
<a href="https://t.me/AYDIN_SAIDI_PYTHON" target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border p-3" style={{borderColor:'var(--tg-border)'}}>
  <MessageCircle size={22}/><span className="min-w-0"><b className="block text-sm">تلگرام سازنده</b><small dir="ltr" className="block opacity-70">@AYDIN_SAIDI_PYTHON</small></span>
</a>
<a href="https://localhost/?j=uvnqhq3r" target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border p-3" style={{borderColor:'var(--tg-border)'}}>
  <ShieldCheck size={22}/><span className="min-w-0"><b className="block text-sm">ارتباط از طریق پاسارگاد</b><small className="block opacity-70">افزودن سازنده با لینک دعوت</small></span>
</a></div>
</main></section></div>;
