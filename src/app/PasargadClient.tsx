'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';

const PasargadApp = dynamic(() => import('../App').then((mod) => mod.default), {
  ssr: false,
  loading: () => (
    <div
      dir="rtl"
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0b1a28',
        color: '#fbf3e5',
        fontSize: 16,
        fontWeight: 600,
      }}
    >
      در حال آماده‌سازی پاسارگاد…
    </div>
  ),
});

export function PasargadClient() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      const register = () => {
        navigator.serviceWorker.register('/pasargad-worker.js').catch(() => {});
      };
      if (document.readyState === 'complete') register();
      else window.addEventListener('load', register, { once: true });
      return () => window.removeEventListener('load', register);
    }
  }, []);

  return <PasargadApp />;
}
