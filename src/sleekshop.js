// Liest den Rezept-Status (Attribut "signed") einer Bestellung aus der mary.now-Instanz.
// Nur lesend, über die normale Sleekshop-API (licence_username/licence_password).
import { config } from './config.js';

export function sleekshopReady() {
  return !!(config.sleekshop.licenceUsername && config.sleekshop.licencePassword);
}

export async function getOrder(id, fetchImpl = fetch) {
  const body = new URLSearchParams({
    licence_username: config.sleekshop.licenceUsername,
    licence_password: config.sleekshop.licencePassword,
    request: 'get_order_by_id', id_order: String(id), language: 'de_DE',
  });
  const res = await fetchImpl(config.sleekshop.url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const data = await res.json();
  if (!res.ok || !data || data.object === 'error') throw new Error('Sleekshop: ' + (data && (data.message || data.status) || res.status));
  return data;
}

// Apotheken-Inhalt (Klasse "pharmacy") lesen – nur für den Apotheken-Typ
export async function getContent(id, fetchImpl = fetch) {
  const body = new URLSearchParams({
    licence_username: config.sleekshop.licenceUsername,
    licence_password: config.sleekshop.licencePassword,
    request: 'get_content_details', id_content: String(id), language: 'de_DE',
  });
  const res = await fetchImpl(config.sleekshop.url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const data = await res.json();
  if (!res.ok || !data || data.object === 'error') throw new Error('Sleekshop: ' + (data && (data.message || data.status) || res.status));
  return data;
}

// mary.now-Apotheke = weder Cannaleo- noch CannaFlow-ID eingetragen (nur dort geht der Ablauf mit Zahlung vor Ort)
const typeCache = new Map(); // id → { type, at }
export async function pharmacyType(id, fetchImpl = fetch) {
  const c = typeCache.get(String(id));
  if (c && Date.now() - c.at < 24 * 3600e3) return c.type;
  const d = await getContent(id, fetchImpl);
  const a = d.attributes || {}, v = k => String((a[k] && (a[k].value ?? a[k])) || '').trim();
  const type = v('cannaleo_id') ? 'cannaleo' : v('cannaflow_id') ? 'cannaflow' : 'marynow';
  typeCache.set(String(id), { type, at: Date.now() });
  return type;
}

export function isSigned(order) {
  const a = order && order.attributes;
  const v = a && a.signed && (a.signed.value ?? a.signed);
  return v === true || v === 'true' || v === '1';
}
