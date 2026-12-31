// Gekoppelte mary.now-Konten pro Gerät. Datenschutz: hier liegt nur Verschlüsseltes (Zugangsdaten + Sitzung).
// Kein Profil (Name, Telefon, Geburtsdatum) – das wird bei jeder Anfrage frisch bei mary.now abgefragt und nicht gespeichert.
import { config } from './config.js';
import { load, save } from './store.js';
import { encrypt, decrypt } from './crypto.js';
import { MaryNowSession } from './marynow.js';

const all = () => load('accounts', {});

export function getAccount(device) { return all()[device] || null; }

export function publicAccount(acc) {
  if (!acc) return { paired: false };
  return { paired: true, pairedAt: acc.pairedAt, email: acc.hint || '' };
}
const maskMail = e => String(e || '').replace(/^(.).*(@.).*$/, '$1…$2…');
const cookiesOf = acc => { try { return acc.sess ? decrypt(acc.sess) : (acc.cookies || {}); } catch { return {}; } };

// Nach erfolgreicher Anmeldung auf der Kopplungsseite
export function storeAccount(device, { email, password, session, user }) {
  const a = all();
  a[device] = { hint: maskMail(email), cred: encrypt({ email, password }), sess: encrypt(session.exportCookies()), pairedAt: Date.now() };
  save('accounts', a);
  return a[device];
}

export function removeAccount(device) {
  const a = all(); const had = !!a[device]; delete a[device]; save('accounts', a); return had;
}

// Alte Einträge (Klartext-E-Mail, Profil, Cookies) beim Start in die neue, verschlüsselte Form bringen
export function migrateAccounts() {
  const a = all();let n=0;
  for (const [dev, acc] of Object.entries(a)) {
    if (acc.profile || acc.email || acc.cookies) { a[dev] = { hint: acc.hint || maskMail(acc.email), cred: acc.cred, sess: acc.sess || encrypt(acc.cookies || {}), pairedAt: acc.pairedAt }; n++; }
  }
  if (n) save('accounts', a);
  return n;
}

// Liefert eine angemeldete Sitzung für das Gerät (meldet sich bei Bedarf neu an)
// fresh=true: immer neue Sitzung mit frischer Anmeldung (wie ein neuer Browser) – für jede Anfrage,
// damit kein alter Warenkorb/CODE-Zustand aus der letzten Bestellung in der Sitzung hängt
export async function sessionFor(device, fetchImpl = fetch, { fresh = false } = {}) {
  const acc = getAccount(device);
  if (!acc) return null;
  const s = new MaryNowSession(config.marynowBase, fetchImpl).importCookies(cookiesOf(acc));
  let me = null;
  if (!fresh) { try { me = await s.me(); } catch { /* Sitzung abgelaufen */ } }
  if (!me || !me.user) {
    const { email, password } = decrypt(acc.cred);
    s.importCookies({});
    await s.start();
    await s.login(email, password);
    me = await s.me();
    if (!me || !me.user) throw new Error('Anmeldung bei mary.now fehlgeschlagen – Gerät bitte neu koppeln');
  }
  const a = all();
  if (a[device]) { a[device].sess = encrypt(s.exportCookies()); delete a[device].cookies; delete a[device].profile; delete a[device].email; save('accounts', a); }
  return { session: s, user: me.user };
}
