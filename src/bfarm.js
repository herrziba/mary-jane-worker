// Prüft alle N Stunden die PZN-Liste des BfArM und merkt sich neue Cannabisblüten.
import { config } from './config.js';
import { load, save } from './store.js';

const EXCLUDE = /extrakt|öl|oel|tropfen|lösung|kapsel|spray|vape|kartusche|harz/i;

// Eine Zeile: PZN;Packungseinheit;Maßeinheit;Bezeichnung;Darreichungsform;
export function parsePznList(text) {
  const out = [];
  let stand = null;
  for (const line of text.split(/\r?\n/)) {
    if (!stand) { const m = /Stand:\s*([0-9.]+)/.exec(line); if (m) stand = m[1]; }
    const f = line.split(';');
    if (f.length < 4 || !/^\d{7,8}$/.test(f[0])) continue;
    const [pzn, , unit, name] = f;
    if (unit.trim().toLowerCase() !== 'g' || EXCLUDE.test(line)) continue;
    const m = /^Cannabis\w*\s*\((.+)\)\s*$/i.exec(name.trim());
    if (!m) continue;
    const inner = m[1].trim();
    if (/^THC\s*[\d,]+/i.test(inner)) continue; // generische "Cannabisblüten (THC 22/CBD 1)"
    const tc = /(\d+(?:,\d+)?)\s*\/\s*(\d+(?:,\d+)?)/.exec(inner);
    out.push({ pzn, name: inner, brand: brandOf(inner), thc: tc ? tc[1] : null, cbd: tc ? tc[2] : null });
  }
  return { stand, items: out };
}

export function brandOf(name) {
  const n = name.replace(/^[\d,]+\s*\/\s*[\d,]+\s+/, '').replace(/^Cannabisblüten\s+/i, '');
  const words = n.split(/[\s_]+/);
  const out = [];
  for (const w of words) { if (/\d/.test(w) || (/^[A-Z]{2,5}$/.test(w) && out.length)) break; out.push(w); if (out.length === 3) break; }
  return out.join(' ') || n;
}

export function groupByBrand(items) {
  const map = new Map();
  for (const it of items) { if (!map.has(it.brand)) map.set(it.brand, []); map.get(it.brand).push(it); }
  return [...map.entries()].map(([brand, list]) => ({ brand, count: list.length, items: list }));
}

export async function checkBfarm({ fetchText = defaultFetch } = {}) {
  const state = load('bfarm', { known: [], newItems: [], stand: null, checkedAt: 0 });
  const text = await fetchText(config.bfarmUrl);
  const { stand, items } = parsePznList(text);
  const known = new Set(state.known);
  let fresh;
  if (!state.known.length) {
    // Erster Lauf: die 220 zuletzt vergebenen PZN gelten als "neu im Markt".
    fresh = [...items].sort((a, b) => Number(b.pzn) - Number(a.pzn)).slice(0, 220);
  } else {
    fresh = items.filter(i => !known.has(i.pzn));
  }
  const now = Date.now();
  const newItems = [...fresh.map(i => ({ ...i, foundAt: now })), ...state.newItems.filter(o => !fresh.some(f => f.pzn === o.pzn))]
    .sort((a, b) => Number(b.pzn) - Number(a.pzn)).slice(0, 400);
  const next = { known: items.map(i => i.pzn), newItems, stand: stand || state.stand, checkedAt: now, lastFound: fresh.length };
  save('bfarm', next);
  return { stand: next.stand, found: fresh.length, total: items.length };
}

export function newOnMarket() {
  const s = load('bfarm', { newItems: [], stand: null, checkedAt: 0 });
  return {
    stand: s.stand,
    checkedAt: s.checkedAt || null,
    nextCheckAt: s.checkedAt ? s.checkedAt + config.bfarmEveryHours * 3600e3 : null,
    lastFound: s.lastFound ?? null,
    brands: groupByBrand(s.newItems),
  };
}

async function defaultFetch(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'mary-jane-worker/0.1' } });
  if (!r.ok) throw new Error('BfArM HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  // Die Datei ist meist Windows-1252/Latin-1 kodiert.
  return new TextDecoder('latin1').decode(buf);
}
