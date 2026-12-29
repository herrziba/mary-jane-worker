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

export function isSigned(order) {
  const a = order && order.attributes;
  const v = a && a.signed && (a.signed.value ?? a.signed);
  return v === true || v === 'true' || v === '1';
}

// Storniert (order_state CANCELED) → kein Rezept mehr zu erwarten, nicht weiter abfragen
export function isCanceled(order) {
  return String(order && order.order_state || '').toUpperCase() === 'CANCELED';
}
