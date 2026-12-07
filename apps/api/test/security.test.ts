import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.DB_FILE = ':memory:';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'vcs-sec-'));
// Cloudflare TURN diaktifkan; tes memastikan alert TIDAK pernah memintanya
process.env.TURNSTILE_SECRET_KEY = 'secret'; process.env.TURNSTILE_SITE_KEY = '1x0000site';

const { buildApp } = await import('../src/server.ts');
const { get, all, run } = await import('../src/db.ts');
const { tick } = await import('../src/lib/notify.ts');
const { WebSocket } = await import('ws');

let siteverify = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init: any) => {
  if (String(url).includes('challenges.cloudflare.com')) { siteverify++; return Response.json({ success: !String(init.body).includes('bad') }); }
  return realFetch(url, init);
}) as any;

let app: Awaited<ReturnType<typeof buildApp>>; let base = '';
before(async () => { app = await buildApp(); await app.listen({ port: 0, host: '127.0.0.1' }); base = `http://127.0.0.1:${(app.server.address() as any).port}`; });
after(async () => { await app.close(); });

class Client {
  cookie = '';
  async req(method: string, path: string, body?: any) {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { 'x-requested-with': 'vcs', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? await res.json() as any : null };
  }
  get = (p: string) => this.req('GET', p); post = (p: string, b: any = {}) => this.req('POST', p, b); patch = (p: string, b: any) => this.req('PATCH', p, b); put = (p: string, b: any) => this.req('PUT', p, b);
}
async function owner(email: string) {
  const c = new Client(); const pw = 'Passw0rd-Aman1';
  const r = await c.post('/auth/register', { name: 'Budi Santoso', email, password: pw });
  await c.post('/auth/verify-email', { token: new URL(r.body.dev_verify_url).searchParams.get('token') });
  assert.equal((await c.post('/auth/login', { email, password: pw })).status, 200);
  return c;
}
const car = { name: 'Mobil Harian', plate_number: 'B 1234 ABC', vehicle_type: 'Mobil', brand: 'Toyota', model: 'Avanza', color: 'Putih', owner_display_name: 'Mobil Andri' };
const tokenOf = (u: string) => u.split('/q/')[1];

function openWs(cookie: string) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/api/v1/call-signaling', { headers: { cookie } });
  const msgs: any[] = []; ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
  const waitFor = async (type: string, ms = 2000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const i = msgs.findIndex((m) => m.type === type); if (i >= 0) return msgs.splice(i, 1)[0]; await new Promise((r) => setTimeout(r, 15)); } return null; };
  return new Promise<{ ws: any; msgs: any[]; waitFor: typeof waitFor }>((res, rej) => { ws.on('open', () => res({ ws, msgs, waitFor })); ws.on('error', rej); });
}

const T = { turnstile_token: 'good-token-1234567' };

test('Turnstile: wajib untuk laporan, notifikasi, dan panggilan; token buruk ditolak; kunci situs terlihat publik', async () => {
  const o = await owner('ts@example.com');
  const v = (await o.post('/vehicles', car)).body.vehicle; const t = tokenOf(v.qr.public_url);
  const vis = new Client();
  assert.equal((await vis.get(`/public/vehicles/${t}`)).body.captcha.site_key, '1x0000site');
  assert.equal((await vis.post(`/public/vehicles/${t}/alerts`, {})).body.error.code, 'CAPTCHA_REQUIRED');
  assert.equal((await vis.post(`/public/vehicles/${t}/alerts`, { turnstile_token: 'bad-token-1234567' })).body.error.code, 'CAPTCHA_FAILED');
  assert.equal((await vis.post(`/public/vehicles/${t}/reports`, { category: 'PARKING', message: 'halo', ...T })).status, 201);
  assert.equal((await vis.post(`/public/vehicles/${t}/reports`, { category: 'PARKING', message: 'halo' })).status, 400);
  assert.equal((await vis.post('/public/calls', { vehicle_token: t, client_id: 'client-ts-1' })).body.error.code, 'CAPTCHA_REQUIRED');
  assert.ok(siteverify >= 2);
});

test('batas harian notifikasi mendesak, jeda eskalasi, dan blokir sumber (IP + perangkat)', async () => {
  const { setSetting } = await import('../src/db.ts');
  setSetting('alert_cooldown_seconds', 0); setSetting('alerts_daily_limit', 2);
  const o = await owner('daily@example.com');
  const v = (await o.post('/vehicles', { ...car, plate_number: 'B 9 DL' })).body.vehicle; const t = tokenOf(v.qr.public_url);
  const vis = new Client();
  assert.equal((await vis.post(`/public/vehicles/${t}/alerts`, T)).status, 201);
  assert.equal((await vis.post(`/public/vehicles/${t}/alerts`, T)).status, 201);
  const r3 = await vis.post(`/public/vehicles/${t}/alerts`, T);
  assert.equal(r3.status, 429); assert.equal(r3.body.error.code, 'DAILY_LIMIT'); assert.equal(r3.body.error.fallback, 'message');
  // laporan biasa tetap bisa
  assert.equal((await vis.post(`/public/vehicles/${t}/reports`, { category: 'ACCESS', message: 'tetap bisa', ...T })).status, 201);

  // jeda eskalasi: dengan cooldown dasar 60 dtk, notifikasi kedua dari sumber yang sama harus menunggu 120 dtk
  setSetting('alert_cooldown_seconds', 60); setSetting('alerts_daily_limit', 10);
  run("UPDATE reports SET created_at=? WHERE vehicle_id=? AND urgent=1", new Date(Date.now() - 90_000).toISOString(), v.id);
  const esc = await vis.post(`/public/vehicles/${t}/alerts`, T);
  assert.equal(esc.status, 429); assert.equal(esc.body.error.code, 'COOLDOWN');
  setSetting('alert_cooldown_seconds', 0);

  // blokir dari laporan memblokir IP dan penanda perangkat
  const rep = all<any>("SELECT id, source_ip_hash, visitor_hash FROM reports WHERE vehicle_id=? ORDER BY created_at DESC", v.id)[0];
  assert.ok(rep.visitor_hash && rep.source_ip_hash);
  assert.equal((await o.post(`/reports/${rep.id}/block-source`, {})).status, 200);
  assert.equal(all<any>('SELECT * FROM blocked_sources').filter((b) => [rep.source_ip_hash, rep.visitor_hash].includes(b.source_hash)).length, 2);
  assert.equal((await vis.post(`/public/vehicles/${t}/alerts`, T)).body.error.code, 'SOURCE_BLOCKED');
  assert.equal((await o.req('DELETE', `/reports/${rep.id}/block-source`)).status, 200);
});

test('tautan di pesan pengunjung disembunyikan pada notifikasi; QR dibekukan otomatis oleh banyak laporan penyalahgunaan', async () => {
  const { composeText } = await import('../src/lib/notify.ts');
  const txt = composeText('report.created', { plate: 'B 1', category_label: 'Lainnya', message: 'Klik https://evil.example.com/x atau bit.ly/abc dan www.phish.id/login atau situs.com', at: new Date().toISOString(), reference: 'VCS-1', report_id: 'r' });
  assert.ok(!/evil|phish|situs\.com/.test(txt), txt); assert.match(txt, /\[tautan disembunyikan\]/);

  const { setSetting } = await import('../src/db.ts');
  setSetting('abuse_freeze_threshold', 2);
  const o = await owner('freeze@example.com');
  const v = (await o.post('/vehicles', { ...car, plate_number: 'B 5 FZ' })).body.vehicle; const t = tokenOf(v.qr.public_url);
  const vis = new Client();
  assert.equal((await vis.post('/public/abuse-reports', { vehicle_token: t, message: 'iseng sekali' })).status, 201);
  assert.equal(get<any>('SELECT status FROM vehicles WHERE id=?', v.id).status, 'ACTIVE', 'satu sumber tidak cukup');
  // sumber kedua (hash berbeda) — disisipkan langsung karena semua klien tes berbagi IP
  run("INSERT INTO abuse_events(id,vehicle_id,event_type,source_hash,details,created_at) VALUES ('x2',?,'abuse.reported','other-source','{}',?)", v.id, new Date().toISOString());
  assert.equal((await vis.post('/public/abuse-reports', { vehicle_token: t, message: 'iseng lagi lagi' })).status, 201);
  assert.equal(get<any>('SELECT status FROM vehicles WHERE id=?', v.id).status, 'INACTIVE');
  assert.equal(all<any>("SELECT 1 FROM outbox WHERE event_type='vehicle.frozen'").length, 1);
});

test('QR berisi /q/<token>; pindai → 302 ke URL dinamis /s/<id acak> yang berumur pendek dan mati bersama QR-nya', async () => {
  const { setSetting } = await import('../src/db.ts');
  const o = await owner('scan@example.com');
  const v = (await o.post('/vehicles', { ...car, plate_number: 'B 3 SC' })).body.vehicle;
  assert.match(v.qr.public_url, /\/q\/[A-Za-z0-9_-]{30,}$/);
  const t = tokenOf(v.qr.public_url);
  const hop = async (path: string) => { const r = await fetch(base + path, { redirect: 'manual' }); return { status: r.status, loc: r.headers.get('location') ?? '', cc: r.headers.get('cache-control') }; };

  const a = await hop(`/q/${t}`), b = await hop(`/q/${t}`), legacy = await hop(`/v/${t}`);
  for (const r of [a, b, legacy]) { assert.equal(r.status, 302); assert.match(r.loc, /^\/s\/[A-Za-z0-9_-]{20,}$/); assert.equal(r.cc, 'no-store'); }
  assert.notEqual(a.loc, b.loc, 'id acak berbeda tiap pindai');
  assert.ok(!a.loc.includes(t), 'URL dinamis tidak memuat token QR');

  const sid = a.loc.slice(3);
  const info = await new Client().get(`/public/vehicles/${sid}`);
  assert.equal(info.status, 200); assert.equal(info.body.vehicle.plate_number, 'B 3 SC');
  assert.equal((await new Client().post(`/public/vehicles/${sid}/reports`, { category: 'PARKING', message: 'via sesi', ...T })).status, 201);

  // token tak dikenal: tetap redirect, halaman menampilkan 404
  const unk = await hop('/q/' + 'x'.repeat(43)); assert.equal(unk.status, 302);
  assert.equal((await new Client().get(`/public/vehicles/${unk.loc.slice(3)}`)).status, 404);

  // kedaluwarsa
  run("UPDATE scan_sessions SET expires_at=? WHERE expires_at>?", new Date(Date.now() - 1000).toISOString(), new Date().toISOString());
  const gone = await new Client().get(`/public/vehicles/${sid}`);
  assert.equal(gone.status, 410); assert.equal(gone.body.error.code, 'SESSION_EXPIRED');
  // QR dicabut → sesi baru menampilkan tidak aktif
  const c = await hop(`/q/${t}`); setSetting('scan_session_minutes', 120);
  await o.post(`/vehicles/${v.id}/qr/revoke`, {});
  assert.equal((await new Client().get(`/public/vehicles/${c.loc.slice(3)}`)).body.active, false);
});

test('stiker cetak: PNG templat dengan QR kendaraan', async () => {
  const o = await owner('stk@example.com');
  const v = (await o.post('/vehicles', { ...car, plate_number: 'B 4 STK' })).body.vehicle;
  const r = await fetch(`${base}/api/v1/vehicles/${v.id}/qr?format=sticker`, { headers: { cookie: o.cookie, 'x-requested-with': 'vcs' } });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png');
  const b = Buffer.from(await r.arrayBuffer()); assert.equal(b.subarray(1, 4).toString(), 'PNG');
  const m = await (await import('sharp')).default(b).metadata(); assert.deepEqual([m.width, m.height], [1536, 1024]);
});
