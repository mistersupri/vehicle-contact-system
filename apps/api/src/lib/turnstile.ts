import { config } from '../config.ts';
import { AppError } from './http.ts';

export const turnstileEnabled = () => !!config.turnstileSecret;

/** Verifikasi token Cloudflare Turnstile (sekali pakai). Dilewati bila TURNSTILE_SECRET_KEY kosong. */
export async function requireHuman(token: unknown, ip: string): Promise<void> {
  if (!turnstileEnabled()) return;
  if (typeof token !== 'string' || token.length < 10 || token.length > 4096) throw new AppError(400, 'CAPTCHA_REQUIRED', 'Selesaikan verifikasi keamanan terlebih dahulu');
  let ok = false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: config.turnstileSecret, response: token, remoteip: ip }), signal: AbortSignal.timeout(8000),
    });
    ok = !!((await r.json()) as any).success;
  } catch { throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'Verifikasi keamanan sedang tidak tersedia. Coba lagi.'); }
  if (!ok) throw new AppError(400, 'CAPTCHA_FAILED', 'Verifikasi keamanan gagal. Muat ulang dan coba lagi.');
}
