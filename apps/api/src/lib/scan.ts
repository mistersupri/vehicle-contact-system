import { randomBytes } from 'node:crypto';
import { get, getSetting, now, run } from '../db.ts';
import { hmac } from './security.ts';

/** Buat sesi pindai berumur pendek untuk QR; token tak dikenal tetap diberi id acak (halaman menampilkan "QR tidak dikenali"). */
export function createScanSession(qrToken: string): string {
  const sid = randomBytes(18).toString('base64url');
  const qr = qrToken.length <= 200 ? get<{ id: string }>('SELECT id FROM qr_codes WHERE token_hash=?', hmac(qrToken, 'qr')) : undefined;
  if (!qr) return sid;
  const t = Date.now();
  run('DELETE FROM scan_sessions WHERE expires_at<?', new Date(t - 86400_000).toISOString());
  run('INSERT INTO scan_sessions(id_hash,qr_id,created_at,expires_at) VALUES (?,?,?,?)', hmac(sid, 'scan'), qr.id, new Date(t).toISOString(), new Date(t + getSetting('scan_session_minutes') * 60_000).toISOString());
  return sid;
}
