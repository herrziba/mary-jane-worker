// Der Ablauf der mary.now-Website, Schritt für Schritt – mit den Antworten vom Gerät.
//
//  Website-Seite             Aufruf, den die Seite macht          Worker
//  address-search.html   →   /ajax_search_address                 Adresse → Koordinaten
//  pharmacy-selection    →   POST /api/pharmacies                 Apotheke vom Gerät suchen
//  blueten.html          →   GET  /api/category/:id               Bestand der Apotheke
//  ausschluss/fragebogen →   (nur lokal gespeichert)              Antworten f3–f25 vom Gerät
//  blueten.html „Weiter“ →   POST /api/questionnaire              Server prüft + baut Warenkorb
//  checkout.html CODE    →   POST /api/coupon  {code:"NOW"}       Code einlösen
//  checkout.html         →   GET  /api/me                         Warenkorb + Summen
//  checkout „Bestellen“  →   POST /api/checkout                   NUR wenn scharf geschaltet
//
// Im Trockenlauf endet der Ablauf direkt vor /api/checkout. Nichts wird bestellt,
// und laut mary.js speichert /api/questionnaire noch nichts.
import { MaryNowSession, pharmacyList } from './marynow.js';
import { config } from './config.js';
import { ageFromDob } from './rules.js';
import { getOrder, sleekshopReady, pharmacyType } from './sleekshop.js';

// Fehlercodes des mary.now-Servers → Text fürs Gerät (gleiche Texte wie auf der Website)
export const SITE_ERRORS = {
  treatment_not_possible: 'Nach deinen Angaben ist eine Fernbehandlung leider nicht möglich.',
  invalid_answers: 'Bitte prüfe deine Angaben im Fragebogen.',
  product_not_available: 'Ein gewähltes Produkt ist nicht mehr in dieser Menge verfügbar.',
  invalid_pharmacy: 'Die gewählte Apotheke ist für diese Versandart nicht verfügbar.',
  invalid_input: 'Bitte prüfe deine persönlichen Daten und deine Adresse.',
  invalid_payment: 'Die gewählte Zahlungsart ist nicht verfügbar.',
  questionnaire_missing: 'Der Fragebogen fehlt.',
  cart_mismatch: 'Der Warenkorb passt nicht zur Auswahl.',
  checkout_failed: 'Die Bestellung konnte nicht angelegt werden.',
};

export class FlowError extends Error {
  constructor(step, message, extra = {}) { super(message); this.step = step; Object.assign(this, extra); }
}

const round = n => Math.round(n * 100) / 100;
const cleanObj = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null && v !== ''));

// account: { session, user } aus accounts.sessionFor() – nötig für Zahlung vor Ort
export async function runFlow(req, { base = config.marynowBase, fetchImpl = fetch, dryRun = config.dryRun, account = null } = {}) {
  if (!account) throw new FlowError('pairing', 'Gerät ist nicht mit einem mary.now-Konto gekoppelt. Zahlung vor Ort geht nur mit Konto.');
  const s = account.session;
  const step = async (name, fn) => {
    try { return await fn(); } catch (e) {
      if (e instanceof FlowError) throw e;
      const code = e.data && e.data.error;
      const detail = e.data ? (e.data.message || e.data.error || JSON.stringify(e.data)).toString().slice(0, 160) : '';
      const msg = name === 'coupon'
        ? `mary.now hat den CODE ${config.checkoutCode} abgelehnt${detail ? ' (' + detail + ')' : ''}.`
        : (SITE_ERRORS[code] || (detail ? `${e.message} – ${detail}` : e.message));
      console.log('[mary.now]', name, e.status, JSON.stringify(e.data || null).slice(0, 500));
      throw new FlowError(name, msg, { siteError: code || null, fields: (e.data && e.data.fields) || [], trace: s.trace });
    }
  };

  // 1) Angemeldete Sitzung (Konto des Geräts) – Personendaten kommen aus dem Konto
  const u = account.user || {};
  const p = { firstname: u.firstname, lastname: u.lastname, email: u.email, phone: u.phone, dob: u.birthday, ...cleanObj(req.patient) };
  const missing = ['firstname', 'lastname', 'email', 'phone', 'dob'].filter(k => !p[k]);
  if (missing.length) throw new FlowError('patient', 'Im Konto fehlen Angaben: ' + missing.join(', ') + '. Bitte am Gerät ergänzen.', { fields: missing });
  const age = ageFromDob(p.dob);
  if (age === null) throw new FlowError('patient', 'Geburtsdatum ungültig (TT.MM.JJJJ).', { fields: ['dob'] });
  if (age < config.rules.minAge) throw new FlowError('patient', `Mindestalter ${config.rules.minAge} Jahre.`, { fields: ['dob'] });

  // 2) Adresse → Koordinaten (wie address-search.html)
  const a = req.address;
  const geo = await step('address', async () => {
    const hits = await s.searchAddress(`${a.street} ${a.number}, ${a.zip} ${a.city}`);
    const h = Array.isArray(hits) ? hits[0] : null;
    return h ? { lat: parseFloat(h.lat), lon: parseFloat(h.lon) } : { lat: null, lon: null };
  });

  // 3) Apotheken suchen und die vom Gerät gewählte nehmen (Abholung)
  const pharmacy = await step('pharmacy', async () => {
    const list = pharmacyList(await s.pharmacies({ zip: a.zip, lat: geo.lat, lon: geo.lon }));
    const ph = list.find(p => String(p.id) === String(req.pharmacyId));
    if (!ph) throw new FlowError('pharmacy', 'Die gewählte Apotheke wird für diese Adresse nicht angezeigt.', { available: list.map(p => ({ id: p.id, name: p.name })) });
    if (ph.pickup === false) throw new FlowError('pharmacy', 'Diese Apotheke bietet keine Abholung an.');
    let type = 'unbekannt'; try { type = await pharmacyType(ph.id, fetchImpl); } catch { /* unten abgelehnt */ }
    if (type !== 'marynow') throw new FlowError('pharmacy', 'Über das Gerät geht nur eine mary.now-Apotheke.');
    return ph;
  });

  // 4) Bestand der Apotheke laden und Auswahl abgleichen
  const items = await step('products', async () => {
    const data = await s.category(pharmacy.productCategory);
    const products = (data && Array.isArray(data.items) ? data.items : []).filter(x => x.type === 'product');
    return req.items.map(it => {
      const p = products.find(x => String(x.id) === String(it.productId));
      if (!p) throw new FlowError('products', `Produkt ${it.productId} gibt es in dieser Apotheke nicht.`);
      const step = Number(p.size) || 5; // Packungsgröße: 3 g oder 5 g, je nach Sorte
      if (Number(it.grams) % step !== 0) throw new FlowError('products', `${p.name}: nur in ${step}-g-Schritten bestellbar.`, { step: step, productId: p.id });
      const cultivar = String(p.shortDescription || '').split(/<br\s*\/?>/i)[0].trim();
      return { productId: p.id, name: p.name, cultivar, grams: Number(it.grams), price: p.price, size: p.size, unit: p.unit, stock: p.stock };
    });
  });

  const products = items.map(i => ({ productId: i.productId, grams: i.grams }));
  const answers = req.answers;

  // 5) „Weiter“ auf blueten.html: Server prüft Antworten + Auswahl, baut den Warenkorb
  await step('questionnaire', () => s.questionnaire({ mode: 'pickup', pharmacyId: pharmacy.id, answers, products }));

  // 6) CODE an der Kasse (Pflicht für Zahlung vor Ort)
  // Ist der CODE im Warenkorb des Kontos schon drin, lehnt mary.now ein zweites Einlösen ab → dann einfach weiter
  let state = await step('coupon', async () => {
    try { const r = await s.coupon(config.checkoutCode); console.log('[mary.now] CODE eingelöst, hasCoupon=' + (r && r.hasCoupon)); return r; }
    catch (e) {
      const st = await s.me().catch(() => null);
      if (st && st.hasCoupon) { console.log('[mary.now] CODE war schon eingelöst – weiter'); return st; }
      throw e;
    }
  });
  // 7) Stand der Kasse (Warenkorb, Summen)
  state = await step('checkoutState', () => s.me()) || state;
  const kasse = st => st ? `Konto ${st.user ? 'angemeldet' : 'NICHT angemeldet'}, CODE ${st.hasCoupon ? 'drin' : 'fehlt'}, Summe ${st.cart ? st.cart.sum : '?'}` : 'kein Stand';
  if (state && state.canPayOnSite === false) {
    console.log('[mary.now] canPayOnSite=false –', kasse(state), JSON.stringify((state.cart && state.cart.contents || []).map(c => [c.type, c.name, c.sum_price])));
    // einmal neu versuchen: CODE erneut einlösen, Stand neu holen
    try { await s.coupon(config.checkoutCode); } catch { /* schon drin */ }
    state = await s.me().catch(() => state);
    if (state && state.canPayOnSite === false)
      throw new FlowError('checkoutState', `Zahlung vor Ort ist laut mary.now gerade nicht möglich (${kasse(state)}).`);
  }
  const checkoutPayload = {
    firstname: p.firstname, lastname: p.lastname, email: p.email, phone: p.phone, birthday: p.dob,
    street: a.street, number: a.number, zip: a.zip, city: a.city,
    note: req.note || '',
    payment: 'onsite', // Bezahlung vor Ort in der Apotheke
    answers, products,
  };

  const summary = {
    pharmacy: { id: pharmacy.id, name: pharmacy.name, street: pharmacy.street, zip: pharmacy.zip, city: pharmacy.city },
    items: items.map(i => ({ name: i.name, cultivar: i.cultivar, grams: i.grams })),
    totalG: items.reduce((n, i) => n + i.grams, 0),
    cartSum: state && state.cart ? round(parseFloat(state.cart.sum) || 0) : null,
    codeApplied: state ? !!state.hasCoupon : null,
    canPayOnSite: state ? state.canPayOnSite !== false : null,
  };

  // 8) Bestellen – nur scharf, wenn ausdrücklich freigeschaltet
  if (dryRun) return { dryRun: true, stoppedBefore: 'POST /api/checkout', summary, wouldSend: redact(checkoutPayload), trace: s.trace };
  if (!config.realOrdersConfirmed) throw new FlowError('checkout', 'Echte Bestellungen sind nicht freigeschaltet (CONFIRM_REAL_ORDERS=JA fehlt).');
  const res = await step('checkout', () => s.checkout(checkoutPayload));
  const orderId = res && res.orderId;
  // Sleekshop zählt Bestellnummer und interne ID getrennt (z. B. ID 8082 = Bestellnummer 8083)
  let orderNumber = null;
  if (orderId && sleekshopReady()) { try { orderNumber = (await getOrder(orderId)).order_number || null; } catch { /* ohne Nummer weiter */ } }
  return { dryRun: false, orderId, orderNumber, summary, trace: s.trace };
}

// Für Protokoll und Gerät: Gesundheitsangaben und Kontaktdaten nicht im Klartext zurückgeben
function redact(pl) {
  const mask = v => (v ? String(v).slice(0, 1) + '…' : v);
  return { ...pl, lastname: mask(pl.lastname), email: mask(pl.email), phone: mask(pl.phone), birthday: '**.**.' + String(pl.birthday).slice(-4),
    answers: Object.fromEntries(Object.keys(pl.answers).map(k => [k, '(gesetzt)'])) };
}
