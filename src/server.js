// mary-jane-worker: kleine HTTP-API für das Gerät (ohne externe Pakete).
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { config } from './config.js';
import { load, save } from './store.js';
import { encrypt, decrypt } from './crypto.js';
import { validateRequest } from './rules.js';
import { runFlow, FlowError } from './flow.js';
import { MaryNowSession, pharmacyList } from './marynow.js';
import { FIELDS } from './questionnaire.js';
import { getAccount, publicAccount, removeAccount, sessionFor, migrateAccounts } from './accounts.js';
import { startPairing, pairLogin, pairRegisterStart, pairRegisterVerify, PAIR_PAGE } from './pairing.js';
import { getOrder, isSigned, isCanceled, sleekshopReady } from './sleekshop.js';
import { checkBfarm, newOnMarket } from './bfarm.js';

const log = (...a) => console.log(new Date().toISOString(), ...a);

// Status fürs Gerät: In Prüfung → Rezept ausgestellt (signed in Sleekshop) → Abgeholt (am Gerät bestätigt)
function statusOf(r, now = Date.now()) {
  if (r.pickedUpAt) return 'Abgeholt';
  if (r.dryRun) return now - r.createdAt < config.reviewMinutes * 60e3 ? 'In Prüfung' : 'Rezept ausgestellt'; // Simulation
  return r.signed ? 'Rezept ausgestellt' : 'In Prüfung';
}

// Datenschutz: Bestell-Inhalt (Apotheke, Sorten, Gramm, Summe) liegt nur verschlüsselt auf dem Server
// und wird nach RETENTION_DAYS (Standard 7) automatisch gelöscht.
function summaryOf(r) { try { return r.enc ? decrypt(r.enc) : (r.summary || null); } catch { return null; } }
const EMPTY_SUM = { pharmacy: { name: '' }, items: [], totalG: 0, cartSum: null };
export function loadRequests() {
  const all = load('requests', []);const keep = Date.now() - config.retentionDays * 864e5;
  let changed = false;
  const out = all.filter(r => r.createdAt >= keep).map(r => { if (r.summary && !r.enc) { changed = true; const { summary, ...rest } = r; return { ...rest, enc: encrypt(summary) }; } return r; });
  if (changed || out.length !== all.length) save('requests', out);
  return out;
}
function publicRequest(r) {
  const status = statusOf(r);const sum = summaryOf(r) || EMPTY_SUM;
  const left = status === 'In Prüfung' && r.dryRun ? Math.max(0, Math.ceil((r.createdAt + config.reviewMinutes * 60e3 - Date.now()) / 60e3)) : 0;
  return { id: r.id, createdAt: r.createdAt, status, minutesLeft: left, pharmacy: sum.pharmacy.name, totalG: sum.totalG,
    items: sum.items.map(i => ({ name: i.cultivar || i.name, grams: i.grams })), cartSum: sum.cartSum,
    dryRun: r.dryRun, orderId: r.orderId || null, orderNumber: r.orderNumber || null, signedAt: r.signedAt || null, pickedUpAt: r.pickedUpAt || null,
    canMarkPickedUp: status === 'Rezept ausgestellt' };
}

function send(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
  res.end(html);
}

async function readJson(req, limit = 64 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Anfrage zu groß'), { code: 413 }); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Ungültiges JSON'), { code: 400 }); }
}

function deviceOf(req) {
  const key = req.headers['x-device-key'];
  if (!key) return null;
  const ok = config.deviceKeys.some(k => k.length === key.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(key)));
  return ok ? crypto.createHash('sha256').update(key).digest('hex').slice(0, 12) : null;
}

// Apotheken-Suche über die Website; merkt sich die Kategorie für den Bestand
const phCache = new Map();
async function findPharmacies(plz) {
  const s = new MaryNowSession(config.marynowBase);
  let geo = { lat: null, lon: null };
  try { const h = await s.searchAddress(plz + ' Deutschland'); if (Array.isArray(h) && h[0]) geo = { lat: parseFloat(h[0].lat), lon: parseFloat(h[0].lon) }; } catch { /* ohne Koordinaten weiter */ }
  const list = pharmacyList(await s.pharmacies({ zip: plz, lat: geo.lat, lon: geo.lon }));
  list.forEach(ph => phCache.set(String(ph.id), ph));
  return list;
}
const publicPharmacy = ph => ({ id: ph.id, name: ph.name, street: ph.street, zip: ph.zip, city: ph.city, distance: ph.distance ?? null,
  isOpen: ph.isOpen ?? null, openingToday: ph.openingToday || null, pickup: ph.pickup !== false, express: !!ph.express, fastService: !!ph.fastService, premium: !!ph.premium });

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (req.method === 'GET' && p === '/health')
        return send(res, 200, { ok: true, dryRun: config.dryRun, realOrders: !config.dryRun && config.realOrdersConfirmed, site: config.marynowBase, code: config.checkoutCode });

      // Emulator im Live-Modus (spricht mit diesem Worker)
      if (req.method === 'GET' && (p === '/geraet' || p === '/geraet/')) {
        let html;
        try { html = fs.readFileSync(new URL('../public/geraet.html', import.meta.url)); } catch { return send(res, 404, { error: 'geraet.html fehlt' }); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(html);
      }
      // Flash-Seite: Firmware per Web Serial aus dem Browser aufs Gerät
      if (req.method === 'GET' && (p === '/flash' || p.startsWith('/flash/'))) {
        if (p === '/flash') { res.writeHead(301, { Location: '/flash/' }); return res.end(); }
        const name = p === '/flash/' ? 'index.html' : p.slice(7);
        if (!/^[a-z0-9-]+\.(html|json|bin)$/.test(name)) return send(res, 404, { error: 'nicht gefunden' });
        const file = new URL('../public/flash/' + name, import.meta.url);
        let st; try { st = fs.statSync(file); } catch { return send(res, 404, { error: 'nicht gefunden' }); }
        const type = name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.json') ? 'application/json' : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
        const rs = fs.createReadStream(file); rs.on('error', () => res.destroy()); return rs.pipe(res);
      }
      // NFC-Collectibles: Seite, die sich auf dem Handy beim Scannen des Tags öffnet
      if (req.method === 'GET' && p.startsWith('/c/')) {
        const m = /^\/c\/([a-z0-9-]+)(\.jpg)?\/?$/.exec(p);
        if (!m) return send(res, 404, { error: 'nicht gefunden' });
        const file = new URL('../public/c/' + m[1] + (m[2] ? '.jpg' : '.html'), import.meta.url);
        let st; try { st = fs.statSync(file); } catch { return send(res, 404, { error: 'unbekanntes Collectible' }); }
        res.writeHead(200, { 'Content-Type': m[2] ? 'image/jpeg' : 'text/html; charset=utf-8', 'Content-Length': st.size, 'Cache-Control': m[2] ? 'public, max-age=86400' : 'no-cache' });
        const rs = fs.createReadStream(file); rs.on('error', () => res.destroy()); return rs.pipe(res);
      }
      // Produktbilder aus Sleekshop über den Worker (gleiche Herkunft für den Emulator)
      if (req.method === 'GET' && p === '/api/img') {
        let u; try { u = new URL(url.searchParams.get('u') || ''); } catch { return send(res, 400, { error: 'u fehlt' }); }
        if (u.protocol !== 'https:' || !/(^|\.)sleekshop\.net$/.test(u.hostname)) return send(res, 400, { error: 'nur Sleekshop-Bilder' });
        const r = await fetch(u);
        if (!r.ok) return send(res, 502, { error: 'Bild nicht erreichbar' });
        res.writeHead(200, { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
        return res.end(Buffer.from(await r.arrayBuffer()));
      }

      // Kopplungsseite (wird am Handy über den QR-Code des Geräts geöffnet)
      if (req.method === 'GET' && p === '/koppeln') return sendHtml(res, PAIR_PAGE);
      if (req.method === 'POST' && p === '/koppeln/login') return send(res, 200, await pairLogin(await readJson(req)));
      if (req.method === 'POST' && p === '/koppeln/register/start') return send(res, 200, await pairRegisterStart(await readJson(req)));
      if (req.method === 'POST' && p === '/koppeln/register/verify') return send(res, 200, await pairRegisterVerify(await readJson(req)));

      // Öffentliche Lese-Endpunkte (direkt von der mary.now-Website)
      if (req.method === 'GET' && p === '/api/questionnaire') return send(res, 200, { fields: FIELDS });
      if (req.method === 'GET' && p === '/api/pharmacies') {
        const plz = url.searchParams.get('plz') || '';
        if (!/^\d{5}$/.test(plz)) return send(res, 400, { error: 'plz: 5 Ziffern' });
        const list = await findPharmacies(plz);
        return send(res, 200, { pharmacies: list.map(publicPharmacy) });
      }
      let m;
      if (req.method === 'GET' && (m = /^\/api\/pharmacies\/(\d+)\/stock$/.exec(p))) {
        const ph = phCache.get(m[1]);
        if (!ph) return send(res, 404, { error: 'Apotheke unbekannt – zuerst /api/pharmacies?plz= abfragen' });
        const data = await new MaryNowSession(config.marynowBase).category(ph.productCategory);
        const products = (data && data.items || []).filter(x => x.type === 'product').map(x => ({
          id: x.id, name: x.name, cultivar: String(x.shortDescription || '').split(/<br\s*\/?>/i)[0].trim(),
          details: String(x.shortDescription || '').split(/<br\s*\/?>/i).map(t => t.replace(/[\u200b\s]+/g, ' ').trim()).filter(Boolean).slice(1),
          price: x.price, size: x.size, unit: x.unit, step: Number(x.size) || 5, stock: x.stockActive ? x.stock : null, image: x.image }));
        return send(res, 200, { pharmacy: publicPharmacy(ph), products });
      }
      if (req.method === 'GET' && p === '/api/new-on-market') return send(res, 200, newOnMarket());

      // Ab hier nur mit Geräte-Schlüssel
      const device = deviceOf(req);
      if (!device) return send(res, 401, { error: 'Geräte-Schlüssel fehlt oder ungültig' });
      const all = loadRequests();

      // Kopplung
      if (req.method === 'POST' && p === '/api/pair/start') {
        const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
        return send(res, 200, startPairing(device, origin));
      }
      if (req.method === 'GET' && p === '/api/pair') return send(res, 200, publicAccount(getAccount(device)));
      if (req.method === 'DELETE' && p === '/api/pair') return send(res, 200, { removed: removeAccount(device) });

      if (req.method === 'POST' && p === '/api/requests') {
        const body = await readJson(req);
        const checked = validateRequest(body);
        if (!checked.ok) return send(res, 422, { error: 'Anfrage ungültig', details: checked.errors });
        const q0 = quotaFor(all, device);
        if (q0.busy) return send(res, 409, { error: 'Es läuft schon eine Rezeptanfrage. Bitte warte, bis sie fertig ist.', step: 'busy', quota: q0 });
        if (q0.left <= 0) return send(res, 429, { error: `Tageslimit erreicht: ${q0.limit} Rezeptanfragen pro Tag.`, step: 'limit', quota: q0 });
        INFLIGHT.add(device);
        let result;
        try {
          const account = await sessionFor(device, fetch, { fresh: true }).catch(e => { throw new FlowError('pairing', e.message); });
          result = await runFlow(body, { account });
        }
        catch (e) {
          if (!(e instanceof FlowError)) throw e;
          log('[ABBRUCH]', e.step, e.message, e.siteError || '');
          if (e.trace) log('[ABLAUF]', e.trace.map(x => `${String(x.step).replace(/\?.*$/, '?…')} ${x.status} ${x.ms}ms`).join(' | '));
          return send(res, 422, { error: e.message, step: e.step, siteError: e.siteError || null, fields: e.fields || [], ...(e.available ? { available: e.available } : {}) });
        }
        finally { INFLIGHT.delete(device); }
        const rec = { id: result.orderNumber ? '#' + result.orderNumber : '#' + String(Math.floor(1000 + Math.random() * 9000)), device, createdAt: Date.now(), enc: encrypt(result.summary), dryRun: result.dryRun, orderId: result.orderId || null, orderNumber: result.orderNumber || null };
        all.unshift(rec); save('requests', all.slice(0, 500));
        log('[ABLAUF]', (result.trace || []).map(x => `${String(x.step).replace(/\?.*$/, '?…')} ${x.status} ${x.ms}ms`).join(' | '), '· gesamt', (result.trace || []).reduce((a, x) => a + (x.ms || 0), 0) + 'ms');
        log(result.dryRun ? '[TROCKENLAUF]' : '[BESTELLT]', rec.id); // keine Apotheke, Sorten, Mengen oder Beträge im Protokoll
        return send(res, 201, { request: publicRequest(rec), quota: quotaFor(all, device), ...(result.dryRun ? { stoppedBefore: result.stoppedBefore, wouldSend: result.wouldSend, steps: result.trace } : {}) });
      }
      if (req.method === 'GET' && p === '/api/quota') return send(res, 200, quotaFor(all, device));
      if (req.method === 'GET' && p === '/api/requests')
        return send(res, 200, { requests: all.filter(r => r.device === device).map(publicRequest), quota: quotaFor(all, device) });
      if (req.method === 'POST' && (m = /^\/api\/requests\/(.+)\/picked-up$/.exec(p))) {
        const r = all.find(x => x.device === device && x.id === decodeURIComponent(m[1]));
        if (!r) return send(res, 404, { error: 'nicht gefunden' });
        if (statusOf(r) !== 'Rezept ausgestellt') return send(res, 409, { error: 'Abholen geht erst, wenn das Rezept ausgestellt ist.' });
        r.pickedUpAt = Date.now(); save('requests', all);
        return send(res, 200, { request: publicRequest(r) });
      }
      if (req.method === 'GET' && (m = /^\/api\/requests\/(.+)$/.exec(p))) {
        const r = all.find(x => x.device === device && x.id === decodeURIComponent(m[1]));
        return r ? send(res, 200, { request: publicRequest(r) }) : send(res, 404, { error: 'nicht gefunden' });
      }
      if (req.method === 'POST' && p === '/api/new-on-market/check') {
        const r = await checkBfarm();
        return send(res, 200, { ...r, ...newOnMarket() });
      }
      return send(res, 404, { error: 'unbekannter Pfad' });
    } catch (e) {
      log('Fehler', p, e.message);
      return send(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
    }
  });
}

// Tageslimit je Gerät (Kalendertag Europe/Berlin) und nur eine laufende Anfrage gleichzeitig
const INFLIGHT = new Set();
const berlinDay = ts => new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
export function quotaFor(all, device) {
  const today = berlinDay(Date.now());
  const used = all.filter(r => r.device === device && berlinDay(r.createdAt) === today).length;
  return { used, limit: config.dailyLimit, left: Math.max(0, config.dailyLimit - used), busy: INFLIGHT.has(device) };
}

// Rezept-Status: nur offene, echte Bestellungen, selten (Sleekshop nicht im Minutentakt belasten)
export async function checkSigned(fetchImpl = fetch) {
  if (!sleekshopReady()) return { checked: 0, skipped: 'Sleekshop-Zugang fehlt' };
  const all = loadRequests();
  const open = all.filter(r => !r.dryRun && r.orderId && !r.signed && !r.canceled && !r.pickedUpAt && Date.now() - r.createdAt < 14 * 864e5);
  let signed = 0, canceled = 0;
  for (const r of open) {
    try {
      const o = await getOrder(r.orderId, fetchImpl);
      if (isCanceled(o)) { r.canceled = true; r.canceledAt = Date.now(); canceled++; }
      else if (isSigned(o)) { r.signed = true; r.signedAt = Date.now(); signed++; }
    } catch (e) { log('Status-Fehler', r.id, e.message); }
  }
  if (signed || canceled) save('requests', all);
  return canceled ? { checked: open.length, signed, canceled } : { checked: open.length, signed };
}

function scheduleStatus() {
  setInterval(() => checkSigned().then(r => r.checked && log('Rezept-Status geprüft', r)), config.statusEveryMinutes * 60e3);
}

// BfArM-Abgleich im Hintergrund
function scheduleBfarm() {
  const run = async () => {
    try { const r = await checkBfarm(); log('BfArM geprüft', r); } catch (e) { log('BfArM-Fehler', e.message); }
  };
  const s = load('bfarm', { checkedAt: 0 });
  const due = !s.checkedAt || Date.now() - s.checkedAt >= config.bfarmEveryHours * 3600e3;
  if (due) setTimeout(run, 5000);
  setInterval(() => {
    const st = load('bfarm', { checkedAt: 0 });
    if (Date.now() - st.checkedAt >= config.bfarmEveryHours * 3600e3) run();
  }, 15 * 60e3);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createServer().listen(config.port, () => {
    try { const n = migrateAccounts(); if (n) log('Konten auf verschlüsselte Form umgestellt:', n); loadRequests(); } catch (e) { log('Datenschutz-Umstellung:', e.message); }
    log(`mary-jane-worker läuft auf Port ${config.port} · Trockenlauf: ${config.dryRun ? 'AN' : 'AUS'} · Code: ${config.checkoutCode}`);
    if (process.env.BFARM_DISABLED !== 'true') scheduleBfarm();
    scheduleStatus();
  });
}
