import { useEffect, useRef } from 'react';

declare global { interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void }; __tsLoad?: Promise<void> } }

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  window.__tsLoad ??= new Promise<void>((res, rej) => {
    const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true;
    s.onload = () => res(); s.onerror = () => rej(new Error('turnstile'));
    document.head.appendChild(s);
  });
  return window.__tsLoad;
}

/** Widget Cloudflare Turnstile. Token sekali pakai: ubah `resetKey` untuk memuat ulang setelah dipakai. */
export function Turnstile({ siteKey, onToken, resetKey = 0 }: { siteKey: string; onToken: (t: string | null) => void; resetKey?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined; let dead = false;
    onToken(null);
    loadScript().then(() => {
      if (dead || !ref.current || !window.turnstile) return;
      id = window.turnstile.render(ref.current, { sitekey: siteKey, callback: (t: string) => onToken(t), 'expired-callback': () => onToken(null), 'error-callback': () => onToken(null), language: 'id', theme: 'light' });
    }).catch(() => onToken(null));
    return () => { dead = true; if (id) window.turnstile?.remove(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey, resetKey]);
  return <div ref={ref} className="flex min-h-[65px] justify-center" aria-label="Verifikasi keamanan" />;
}
