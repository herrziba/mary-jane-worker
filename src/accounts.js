// Gekoppelte mary.now-Konten pro Gerät. Zugangsdaten liegen verschlüsselt im Datenordner.
import { config } from './config.js';
import { load, save } from './store.js';
import { encrypt, decrypt } from './crypto.js';
import { MaryNowSession } from './marynow.js';

const all = () => load('accounts', {});

export function getAccount(device) { return all()[device] || null; }

export function publicAccount(acc) {
  if (!acc) return { paired: false };
  const p = acc.profile || {};
  return { paired: true, pairedAt: acc.pairedAt, name: [p.firstname, p.lastname].filter(Boolean).join(' '),
    email: acc.email.replace(/^(.).*(@.*)$/, '$1…$2'), hasBirthday: !!p.birthday };
}

// Nach erfolgreicher Anmeldung auf der Kopplungsseite
export function storeAccount(device, { email, password, session, user }) {
  const a = all();
  a[device] = { email, cred: encrypt({ email, password }), cookies: session.exportCookies(), profile: pickProfile(user), pairedAt: Date.now() };
  save('accounts', a);
  return a[device];
}

export function removeAccount(device) {
  const a = all(); const had = !!a[device]; delete a[device]; save('accounts', a); return had;
}

function pickProfile(u) {
  u = u || {};
  return { firstname: u.firstname || '', lastname: u.lastname || '', email: u.email || '', phone: u.phone || '', birthday: u.birthday || '' };
}

// Liefert eine angemeldete Sitzung für das Gerät (meldet sich bei Bedarf neu an)
// fresh=true: immer neue Sitzung mit frischer Anmeldung (wie ein neuer Browser) – für jede Anfrage,
// damit kein alter Warenkorb/CODE-Zustand aus der letzten Bestellung in der Sitzung hängt
export async function sessionFor(device, fetchImpl = fetch, { fresh = false } = {}) {
  const acc = getAccount(device);
  if (!acc) return null;
  const s = new MaryNowSession(config.marynowBase, fetchImpl).importCookies(acc.cookies);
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
  if (a[device]) { a[device].cookies = s.exportCookies(); a[device].profile = { ...a[device].profile, ...pickProfile(me.user) }; save('accounts', a); }
  return { session: s, user: me.user };
}
