// Lokaler Test: Worker gegen die nachgebaute mary.now-Testumgebung (inkl. Sleekshop-API).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-marynow.js';

const mock = await startMock();
Object.assign(process.env, {
  MARYNOW_BASE: mock.url, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'mj-')), DEVICE_KEYS: 'test-device-key,zweites-geraet',
  SECRET_KEY: 'test-secret-key-0123456789', SLEEKSHOP_URL: mock.url + '/srv/service/', SLEEKSHOP_LICENCE_USERNAME: 'lic', SLEEKSHOP_LICENCE_PASSWORD: 'pw',
  DAILY_LIMIT: '50',
});
const { config } = await import('../src/config.js');
const { createServer, checkSigned } = await import('../src/server.js');
const { load, save } = await import('../src/store.js');

const srv = createServer().listen(0);
await new Promise(r => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const KEY = { 'X-Device-Key': 'test-device-key', 'Content-Type': 'application/json' };
const KEY2 = { 'X-Device-Key': 'zweites-geraet', 'Content-Type': 'application/json' };
const sample = JSON.parse(fs.readFileSync(new URL('./sample-request.json', import.meta.url)));
const clone = o => JSON.parse(JSON.stringify(o));
const j = async (p, o) => { const r = await fetch(base + p, o); return { status: r.status, body: await r.json().catch(() => null) }; };
const post = (p, b, h = KEY) => j(p, { method: 'POST', headers: h, body: JSON.stringify(b) });
const round = x => Math.round(x * 100) / 100;

let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await t('Health', async () => { const r = await j('/health'); assert.equal(r.body.dryRun, true); assert.equal(r.body.code, 'NOW'); });
await t('Apotheken per PLZ', async () => { const r = await j('/api/pharmacies?plz=22765'); assert.equal(r.body.pharmacies[0].id, 62); });
await t('Bestand mit Schrittgröße pro Sorte', async () => {
  const r = await j('/api/pharmacies/62/stock');
  assert.equal(r.body.products.find(p => p.id === 2577).step, 3); assert.equal(r.body.products.find(p => p.id === 2600).step, 5);
});
await t('Ohne Kopplung → Abbruch „nicht gekoppelt“', async () => {
  const r = await post('/api/requests', sample); assert.equal(r.status, 422); assert.equal(r.body.step, 'pairing');
});

// Kopplung per Anmeldung
let pair;
await t('Kopplung starten → Code + QR-Link', async () => {
  pair = (await post('/api/pair/start', {})).body;
  assert.match(pair.code, /^\d{6}$/); assert.ok(pair.url.endsWith('/koppeln?c=' + pair.code));
  const page = await fetch(base + '/koppeln?c=' + pair.code); assert.match(await page.text(), /Gerät koppeln/);
});
await t('Falsches Passwort → 401', async () => {
  const r = await j('/koppeln/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pair.code, email: 'kunde@example.com', password: 'falsch' }) });
  assert.equal(r.status, 401);
});
await t('Anmelden am Handy → Gerät gekoppelt, Passwort verschlüsselt gespeichert', async () => {
  const r = await j('/koppeln/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pair.code, email: 'kunde@example.com', password: 'geheim123' }) });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.name, 'Test Kunde');
  const st = await j('/api/pair', { headers: KEY }); assert.equal(st.body.paired, true); assert.equal(st.body.email, 'k…@e…');
  const raw = JSON.stringify(load('accounts', {})); assert.ok(!raw.includes('geheim123'));
  assert.ok(!raw.includes('kunde@example.com'), 'E-Mail im Klartext'); assert.ok(!raw.includes('Kunde'), 'Name im Klartext'); assert.ok(!/profile|cookies/.test(raw), 'Profil/Cookies im Klartext');
});
await t('Code ist danach verbraucht', async () => {
  const r = await j('/koppeln/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pair.code, email: 'kunde@example.com', password: 'geheim123' }) });
  assert.equal(r.status, 410);
});

// Schrittgrößen
await t('5 g bei 3-g-Sorte → Abbruch mit Schrittgröße', async () => {
  const b = clone(sample); b.items[0].grams = 5;
  const r = await post('/api/requests', b); assert.equal(r.status, 422); assert.match(r.body.error, /3-g-Schritten/);
});

await t('Trockenlauf mit Konto: Zahlung vor Ort, Daten aus dem Konto, NICHTS bestellt', async () => {
  const r = await post('/api/requests', sample);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.stoppedBefore, 'POST /api/checkout');
  assert.equal(r.body.wouldSend.payment, 'onsite'); assert.equal(r.body.wouldSend.firstname, 'Test');
  assert.equal(r.body.request.cartSum, round(17.97 / 3 * 6 + 39.5));
  assert.equal(mock.state.orders.length, 0);
});
await t('Abgelaufene Sitzung → Worker meldet sich selbst neu an', async () => {
  mock.state.sessions.clear();
  const r = await post('/api/requests', sample); assert.equal(r.status, 201, JSON.stringify(r.body));
});
await t('CODE schon im Warenkorb (422) → trotzdem weiter', async () => {
  mock.state.strictCoupon = true;
  for (const ss of mock.state.sessions.values()) ss.coupon = true;
  const r = await post('/api/requests', sample); mock.state.strictCoupon = false;
  assert.equal(r.status, 201, JSON.stringify(r.body));
});
await t('Ausschlusskriterium → Meldung der Website', async () => {
  const b = clone(sample); b.answers.f20 = 'Ja';
  const r = await post('/api/requests', b); assert.equal(r.body.siteError, 'treatment_not_possible');
});

// Echte Bestellung in der Testumgebung + Rezept-Status + Abgeholt
let real;
await t('Scharf (Testumgebung): Bestellung mit Zahlung vor Ort', async () => {
  config.dryRun = false; config.realOrdersConfirmed = true;
  const r = await post('/api/requests', sample);
  config.dryRun = true; config.realOrdersConfirmed = false;
  assert.equal(r.status, 201, JSON.stringify(r.body)); real = r.body.request;
  assert.equal(real.orderId, 50001); assert.equal(real.orderNumber, 50002); assert.equal(mock.state.orders[0].payment, 'onsite'); assert.equal(real.status, 'In Prüfung');
  assert.equal(real.canMarkPickedUp, false);
});
await t('„Abgeholt“ vor dem Rezept → 409', async () => {
  const r = await post(`/api/requests/${encodeURIComponent(real.id)}/picked-up`, {}); assert.equal(r.status, 409);
});
await t('Sleekshop: signed=true → „Rezept ausgestellt“', async () => {
  assert.deepEqual(await checkSigned(), { checked: 1, signed: 0 });
  mock.state.signed.add(50001);
  assert.deepEqual(await checkSigned(), { checked: 1, signed: 1 });
  assert.deepEqual(await checkSigned(), { checked: 0, signed: 0 }); // wird danach nicht mehr abgefragt
  const r = await j(`/api/requests/${encodeURIComponent(real.id)}`, { headers: KEY });
  assert.equal(r.body.request.status, 'Rezept ausgestellt'); assert.equal(r.body.request.canMarkPickedUp, true);
});
await t('Storniert in Sleekshop → wird nicht mehr abgefragt', async () => {
  const { isCanceled } = await import('../src/sleekshop.js');
  assert.equal(isCanceled({ order_state: 'CANCELED' }), true);
  assert.equal(isCanceled({ order_state: 'OPEN' }), false);
});
await t('Am Gerät „Abgeholt“ → Status Abgeholt', async () => {
  const r = await post(`/api/requests/${encodeURIComponent(real.id)}/picked-up`, {});
  assert.equal(r.status, 200); assert.equal(r.body.request.status, 'Abgeholt');
});
await t('Anderes Gerät sieht die Anfrage nicht', async () => {
  const r = await j(`/api/requests/${encodeURIComponent(real.id)}`, { headers: KEY2 }); assert.equal(r.status, 404);
});

// Registrierung mit SMS
await t('Registrieren am Handy mit SMS-Code → gekoppelt; fehlendes Geburtsdatum wird abgefragt', async () => {
  const p2 = (await post('/api/pair/start', {}, KEY2)).body;
  const d = { code: p2.code, email: 'neu@example.com', password: 'pw12345678', password2: 'pw12345678', phone: '+49 151 1111111' };
  const H = { 'Content-Type': 'application/json' };
  assert.equal((await j('/koppeln/register/start', { method: 'POST', headers: H, body: JSON.stringify(d) })).status, 200);
  assert.equal((await j('/koppeln/register/verify', { method: 'POST', headers: H, body: JSON.stringify({ ...d, sms: '000000' }) })).status, 422);
  assert.equal((await j('/koppeln/register/verify', { method: 'POST', headers: H, body: JSON.stringify({ ...d, sms: '123456' }) })).status, 200);
  const r = await post('/api/requests', sample, KEY2); assert.equal(r.body.step, 'patient');
  const b = clone(sample); b.patient = { firstname: 'Neu', lastname: 'Kunde', dob: '02.02.1992' };
  const r2 = await post('/api/requests', b, KEY2); assert.equal(r2.status, 201, JSON.stringify(r2.body));
});
await t('Nur eine Rezeptanfrage gleichzeitig → zweite bekommt 409', async () => {
  const [a, b] = await Promise.all([post('/api/requests', sample), post('/api/requests', sample)]);
  const st = [a.status, b.status].sort();
  assert.deepEqual(st, [201, 409], JSON.stringify([a.body, b.body]));
  assert.equal((a.status === 409 ? a : b).body.step, 'busy');
});
await t('Tageslimit: Anzeige über /api/quota, danach 429', async () => {
  const q = (await j('/api/quota', { headers: KEY })).body;
  assert.ok(q.used > 0); assert.equal(q.busy, false);
  const old = config.dailyLimit; config.dailyLimit = q.used;
  const r = await post('/api/requests', sample); config.dailyLimit = old;
  assert.equal(r.status, 429); assert.equal(r.body.step, 'limit'); assert.equal(r.body.quota.left, 0);
  assert.equal((await j('/api/requests', { headers: KEY })).body.quota.used, q.used);
});
await t('Entkoppeln', async () => {
  const r = await j('/api/pair', { method: 'DELETE', headers: KEY2 }); assert.equal(r.body.removed, true);
  assert.equal((await j('/api/pair', { headers: KEY2 })).body.paired, false);
});
await t('Datenschutz: Anfragen liegen verschlüsselt und werden nach 7 Tagen gelöscht', async () => {
  const raw = JSON.stringify(load('requests', []));
  assert.ok(raw.length > 2); assert.ok(!/pharmacy|cultivar|totalG|cartSum/.test(raw), 'Bestell-Inhalt im Klartext');
  const list = load('requests', []); list.push({ id: '#alt', device: 'x', createdAt: Date.now() - 8 * 864e5, enc: list[0].enc }); save('requests', list);
  await j('/api/requests', { headers: KEY });
  assert.ok(!load('requests', []).some(r => r.id === '#alt'), 'alte Anfrage nicht gelöscht');
});

srv.close(); mock.srv.close();
console.log(`\n${n} Tests bestanden.`);
