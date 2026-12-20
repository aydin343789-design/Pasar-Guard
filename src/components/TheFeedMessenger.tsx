import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Copy, KeyRound, MessageCircle, Plus, RefreshCw, Send, ShieldCheck, UserRoundPlus, X } from 'lucide-react';
import { theFeedNative } from '../core/thefeedNative';
import type { TheFeedChatClient, TheFeedContact, TheFeedMessages, TheFeedThread } from '../core/thefeedChat';

type Props = { open: boolean; onClose: () => void; onNotify: (message: string) => void };

export const TheFeedMessenger: React.FC<Props> = ({ open, onClose, onNotify }) => {
  const [client, setClient] = useState<TheFeedChatClient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<any>(null);
  const [contacts, setContacts] = useState<TheFeedContact[]>([]);
  const [threads, setThreads] = useState<TheFeedThread[]>([]);
  const [peer, setPeer] = useState('');
  const [messages, setMessages] = useState<TheFeedMessages | null>(null);
  const [draft, setDraft] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [contactName, setContactName] = useState('');
  const [recovery, setRecovery] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);

  const refresh = useCallback(async (c: TheFeedChatClient, selected = '') => {
    const [i, cs, ts] = await Promise.all([c.info(), c.contacts(), c.threads()]);
    setInfo(i); setContacts(cs); setThreads(ts);
    if (selected && i?.exists) setMessages(await c.messages(selected, true));
    else setMessages(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setBusy(true); setError('');
    void theFeedNative.client().then(async c => {
      if (!live) return;
      setClient(c);
      await refresh(c, '');
    }).catch(e => live && setError(e instanceof Error ? e.message : 'راه‌اندازی پیام‌رسان ناموفق بود'))
      .finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [open, refresh]);

  useEffect(() => {
    if (!open || !client || !info?.exists) return;
    const timer = window.setInterval(() => {
      void client.poll().then(() => refresh(client, peer)).catch(() => {});
    }, 25000);
    return () => window.clearInterval(timer);
  }, [open, client, info?.exists, peer, refresh]);

  const selectedName = useMemo(() => contacts.find(c => c.addr === peer)?.name || threads.find(t => t.addr === peer)?.name || peer, [contacts, threads, peer]);

  const selectPeer = async (addr: string) => {
    if (!client) return;
    setPeer(addr); setBusy(true); setError('');
    try { setMessages(await client.messages(addr, true)); }
    catch (e) { setError(e instanceof Error ? e.message : 'دریافت گفتگو ناموفق بود'); }
    finally { setBusy(false); }
  };

  const createIdentity = async () => {
    if (!client) return;
    setBusy(true); setError('');
    try { await client.createIdentity(); await refresh(client, ''); onNotify('هویت مستقل TheFeed ساخته شد. کد بازیابی را نگهداری کنید.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'ساخت هویت ناموفق بود'); }
    finally { setBusy(false); }
  };

  const saveContact = async () => {
    if (!client) return;
    setBusy(true); setError('');
    try { await client.saveContact(address, contactName); setAddress(''); setContactName(''); setAddOpen(false); await refresh(client, address.trim()); onNotify('مخاطب TheFeed اضافه شد.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'افزودن مخاطب ناموفق بود'); }
    finally { setBusy(false); }
  };

  const send = async () => {
    if (!client || !peer || !draft.trim()) return;
    const value = draft; setDraft(''); setBusy(true); setError('');
    try {
      const result = await client.sendText(peer, value);
      if (!result.ok) throw new Error(result.error || 'ارسال پیام انجام نشد');
      await refresh(client, peer);
    } catch (e) { setDraft(value); setError(e instanceof Error ? e.message : 'ارسال پیام ناموفق بود'); }
    finally { setBusy(false); }
  };

  const loadRecovery = async () => {
    if (!client) return;
    try { const r = await client.getRecovery(); setRecovery(r.recovery); setShowRecovery(true); }
    catch (e) { setError(e instanceof Error ? e.message : 'دریافت کد بازیابی ناموفق بود'); }
  };

  const importSeed = async () => {
    if (!client || !recovery.trim()) return;
    setBusy(true); setError('');
    try { await client.importRecovery(recovery); await refresh(client, ''); setShowRecovery(false); onNotify('هویت TheFeed بازیابی شد.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'بازیابی ناموفق بود'); }
    finally { setBusy(false); }
  };

  if (!open) return null;
  const servers = Array.isArray(info?.servers) ? info.servers : [];
  return <div className="fixed inset-0 z-[70] bg-black/55 flex items-stretch justify-center" dir="rtl">
    <section className="w-full max-w-3xl h-full flex flex-col overflow-hidden" style={{ background: 'var(--tg-bg)', color: 'var(--tg-text)' }}>
      <header className="h-14 shrink-0 flex items-center justify-between px-4 border-b" style={{borderColor:'var(--tg-border)'}}>
        <div className="flex items-center gap-2"><MessageCircle size={20}/><b>پیام‌رسان مستقل TheFeed</b></div>
        <button onClick={onClose} className="p-2 rounded-full" aria-label="بستن"><X size={20}/></button>
      </header>
      <main className="flex-1 overflow-y-auto p-4 space-y-4">
        {error && <div className="rounded-xl p-3 text-sm bg-red-500/10 text-red-600">{error}</div>}
        {busy && <div className="text-xs opacity-60">در حال پردازش…</div>}
        {!info?.exists ? <div className="max-w-lg mx-auto mt-8 rounded-2xl p-5 space-y-4 border" style={{borderColor:'var(--tg-border)'}}>
          <div className="flex items-center gap-2"><KeyRound/><b>هویت TheFeed</b></div>
          <p className="text-sm leading-7 opacity-80">این هویت و دفتر مخاطبین کاملاً مستقل از حساب و مخاطبین پاسارگاد است. برای شروع هویت تازه بسازید یا کد بازیابی قبلی را وارد کنید.</p>
          <button disabled={busy} onClick={createIdentity} className="w-full rounded-xl p-3 text-white bg-[var(--tg-accent)]">ساخت هویت جدید</button>
          <textarea value={recovery} onChange={e=>setRecovery(e.target.value)} placeholder="کد بازیابی قبلی را وارد کنید" className="w-full rounded-xl p-3 bg-black/5 min-h-20"/>
          <button disabled={busy || !recovery.trim()} onClick={importSeed} className="w-full rounded-xl p-3 border">بازیابی هویت</button>
        </div> : <>
          <div className="rounded-2xl border p-3 space-y-2" style={{borderColor:'var(--tg-border)'}}>
            <div className="flex items-center justify-between"><span className="font-semibold flex items-center gap-2"><ShieldCheck size={17}/> هویت فعال TheFeed</span><button onClick={loadRecovery} className="text-xs underline">کد بازیابی</button></div>
            <div className="text-xs break-all opacity-70" dir="ltr">{info.address || 'هویت ساخته شده'}</div>
            <button onClick={()=>{if(info.address) void navigator.clipboard?.writeText(info.address).then(()=>onNotify('شناسه کپی شد.'));}} className="text-xs flex items-center gap-1"><Copy size={13}/> کپی شناسه</button>
          </div>
          {showRecovery && <div className="rounded-xl p-3 border space-y-2" style={{borderColor:'var(--tg-border)'}}>
            <b className="text-sm">کد بازیابی محرمانه</b><p className="text-xs text-amber-600">این کد را خارج از گوشی و در جای امن نگهداری کنید؛ آن را برای دیگران ارسال نکنید.</p>
            <div className="font-mono text-sm break-all select-all" dir="ltr">{recovery}</div>
            <button className="text-sm underline" onClick={()=>void navigator.clipboard?.writeText(recovery).then(()=>onNotify('کد بازیابی کپی شد.'))}>کپی کد</button>
            <button className="text-sm underline mr-4" onClick={()=>setShowRecovery(false)}>بستن</button>
          </div>}
          <div className="rounded-xl border p-3 space-y-2" style={{borderColor:'var(--tg-border)'}}>
            <div className="flex justify-between items-center"><b className="text-sm">سرورهای پیام‌رسان</b><button onClick={()=>client && void refresh(client)}><RefreshCw size={16}/></button></div>
            {servers.length ? servers.map((s:any)=><div key={s.key} className="flex items-center justify-between text-xs py-1"><span>{s.name || s.domain} <small dir="ltr" className="opacity-60">{s.domain}</small></span><button className="rounded-lg border px-3 py-1" onClick={async()=>{try{await client?.setServerEnabled(s.key,!s.enabled); if(client) await refresh(client);}catch(e){setError(e instanceof Error?e.message:'تغییر سرور ناموفق بود');}}}>{s.enabled?'فعال':'فعال‌سازی'}</button></div>) : <p className="text-xs opacity-60">هیچ پروفایل سروری در موتور TheFeed پیکربندی نشده است.</p>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[230px_1fr] gap-3 min-h-[360px]">
            <aside className="rounded-xl border p-2 space-y-2" style={{borderColor:'var(--tg-border)'}}>
              <div className="flex justify-between items-center px-2"><b className="text-sm">گفتگوها</b><button onClick={()=>setAddOpen(v=>!v)} aria-label="افزودن مخاطب"><UserRoundPlus size={18}/></button></div>
              {addOpen && <div className="space-y-2 p-2"><input value={address} onChange={e=>setAddress(e.target.value)} placeholder="شناسه TheFeed" dir="ltr" className="w-full rounded-lg p-2 bg-black/5 text-xs"/><input value={contactName} onChange={e=>setContactName(e.target.value)} placeholder="نام مخاطب" className="w-full rounded-lg p-2 bg-black/5 text-xs"/><button disabled={busy} onClick={saveContact} className="w-full rounded-lg p-2 text-xs bg-[var(--tg-accent)] text-white">ذخیره مخاطب</button></div>}
              {[...threads.map(t=>({addr:t.addr,name:t.name || contacts.find(c=>c.addr===t.addr)?.name || t.addr,last:t.lastText})),...contacts.filter(c=>!threads.some(t=>t.addr===c.addr)).map(c=>({addr:c.addr,name:c.name,last:'شروع گفتگو'}))].map(item=><button key={item.addr} onClick={()=>void selectPeer(item.addr)} className="w-full text-right rounded-xl p-2 hover:bg-black/5" style={{background:peer===item.addr?'var(--tg-bg-hover)':'transparent'}}><b className="text-sm block truncate">{item.name}</b><small className="block truncate opacity-60">{item.last || item.addr}</small></button>)}
              {!threads.length && !contacts.length && <p className="text-xs opacity-60 p-2">هنوز مخاطبی ندارید. شناسه طرف مقابل را اضافه کنید.</p>}
            </aside>
            <section className="rounded-xl border flex flex-col min-h-[360px]" style={{borderColor:'var(--tg-border)'}}>
              <div className="p-3 border-b text-sm font-semibold" style={{borderColor:'var(--tg-border)'}}>{peer ? selectedName : 'یک گفتگو را انتخاب کنید'}</div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {(messages?.msgs || []).map((m,i)=><div key={m.seq+'-'+i} className={m.dir==='out'?'mr-auto bg-[var(--tg-accent)] text-white':'ml-auto bg-black/10'} style={{maxWidth:'85%',padding:'9px 12px',borderRadius:14}}><p className="text-sm whitespace-pre-wrap">{m.text}</p><small className="text-[10px] opacity-70">{m.ts ? new Date(m.ts*1000).toLocaleString('fa-IR') : ''}</small></div>)}
                {peer && !messages?.msgs?.length && <p className="text-xs opacity-60 text-center mt-8">هنوز پیامی در این گفتگو نیست.</p>}
              </div>
              <form onSubmit={e=>{e.preventDefault();void send();}} className="p-2 flex gap-2 border-t" style={{borderColor:'var(--tg-border)'}}>
                <input value={draft} onChange={e=>setDraft(e.target.value)} disabled={!peer || busy} placeholder={peer?'پیام شما…':'ابتدا مخاطب را انتخاب کنید'} className="flex-1 min-w-0 rounded-xl p-3 bg-black/5 text-sm"/>
                <button disabled={!peer || busy || !draft.trim()} className="rounded-xl px-4 text-white bg-[var(--tg-accent)]" aria-label="ارسال"><Send size={18}/></button>
              </form>
            </section>
          </div>
        </>}
      </main>
    </section>
  </div>;
};
