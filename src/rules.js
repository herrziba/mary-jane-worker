// Prüft eine Anfrage vom Gerät, bevor der Worker die Website ausführt.
// Die medizinische Bewertung macht der mary.now-Server – hier nur Form und mary.now-Regeln.
import { config } from './config.js';
import { checkAnswers } from './questionnaire.js';

export function ageFromDob(dob) {
  // dob im Format TT.MM.JJJJ (wie das Feld an der mary.now-Kasse)
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(dob || '');
  if (!m) return null;
  const [, d, mo, y] = m.map(Number);
  const birth = new Date(Date.UTC(y, mo - 1, d));
  if (birth.getUTCDate() !== d || birth.getUTCMonth() !== mo - 1) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  const had = now.getUTCMonth() > mo - 1 || (now.getUTCMonth() === mo - 1 && now.getUTCDate() >= d);
  if (!had) age--;
  return age;
}

export function validateRequest(req) {
  const errors = [];
  const r = config.rules;

  // Personendaten kommen aus dem gekoppelten Konto; das Gerät darf einzelne Felder ergänzen (z. B. dob)
  const p = req.patient || {};
  const age = ageFromDob(p.dob);
  if (p.dob && age === null) errors.push('patient.dob ungültig (TT.MM.JJJJ)');
  else if (age !== null && age < r.minAge) errors.push(`Mindestalter ${r.minAge} Jahre`);
  if (p.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email)) errors.push('patient.email ungültig');

  const a = req.address || {};
  for (const k of ['street', 'number', 'zip', 'city']) if (!a[k]) errors.push(`address.${k} fehlt`);
  if (a.zip && !/^\d{5}$/.test(a.zip)) errors.push('address.zip: 5 Ziffern');

  errors.push(...checkAnswers(req.answers));

  if (req.pharmacyId == null || req.pharmacyId === '') errors.push('pharmacyId fehlt');

  const items = Array.isArray(req.items) ? req.items : [];
  if (!items.length) errors.push('Keine Blüten gewählt');
  if (items.length > r.maxProducts) errors.push(`Maximal ${r.maxProducts} Produkte`);
  let total = 0;
  for (const it of items) {
    const g = Number(it.grams);
    if (!it.productId) errors.push('productId fehlt');
    // Schrittgröße (3 g oder 5 g) hängt von der Sorte ab und wird im Ablauf gegen den Bestand geprüft
    if (!Number.isInteger(g) || g <= 0) { errors.push(`Menge ${it.grams} g ungültig`); continue; }
    total += g;
  }
  if (total > r.maxG) errors.push(`Maximal ${r.maxG} g pro Bestellung`);

  return { ok: errors.length === 0, errors, totalG: total };
}
