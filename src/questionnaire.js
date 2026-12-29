// Fragebogen von mary.now (Stand 28.12.2026, aus fragebogen.html / fragebogen2.html / ausschluss.html).
// Die Werte sind die deutschen Optionstexte, genau wie die Website sie an /api/questionnaire schickt.
export const FIELDS = {
  f3:  { page: 'ausschluss', type: 'consent', q: 'Hinweise, Einwilligungen und AGB bestätigt' },
  f8:  { page: 'ausschluss', type: 'bool', optional: true, q: 'Newsletter' },
  f9:  { page: 'fragebogen', type: 'one', q: 'Welche Symptome zeigen sich bei dir?', opts: ['Schlafstörung', 'Chronische Schmerzen', 'AD(H)S', 'Migräne'] },
  f10: { page: 'fragebogen', type: 'textOrNo', q: 'Liegt bereits eine Diagnose vor oder bestehen weitere Symptome?' },
  f11: { page: 'fragebogen', type: 'one', q: 'Wie stark belasten dich deine Symptome (1–10)?', opts: ['größer als 5', 'kleiner als 5'] },
  f12: { page: 'fragebogen', type: 'one', q: 'Seit wann leidest du an der Haupterkrankung?', opts: ['über 12 Monate', '6-12 Monate', 'weniger als 6 Monate'] },
  f14: { page: 'fragebogen', type: 'one', q: 'Hast du bereits einen Arzt aufgesucht?', opts: ['Ja', 'Nein'] },
  f15: { page: 'fragebogen', type: 'one', q: 'Wo wurdest du behandelt?', opts: ['Hausarzt', 'Facharzt', 'Krankenhaus', 'Psychologe', 'Heilpraktiker', 'Eigentherapie'] },
  f16: { page: 'fragebogen', type: 'one', q: 'Hast du Medikamente eingenommen?', opts: ['Ja', 'Nein'] },
  f17: { page: 'fragebogen', type: 'textOrNo', q: 'Falls ja: Name, Dosierung, Einnahme' },
  f18: { page: 'fragebogen', type: 'one', q: 'Andere, nicht-medikamentöse Therapieversuche?', opts: ['Nein, keine weiteren', 'Massagen', 'Physiotherapie', 'Kur', 'Meditation', 'Sonstige'] },
  f19: { page: 'fragebogen2', type: 'one', q: 'Bist du unter 21 Jahre alt?', opts: ['Nein', 'Ja'] },
  f20: { page: 'fragebogen2', type: 'one', q: 'Bist du schwanger oder stillst du?', opts: ['Nein', 'Ja'] },
  f21: { page: 'fragebogen2', type: 'one', q: 'In den letzten 30 Tagen 100 g Blüten oder 1.000 mg Extrakt bezogen?', opts: ['Nein', 'Ja'] },
  f22: { page: 'fragebogen2', type: 'one', q: 'Eine der genannten Vorerkrankungen?', opts: ['Nein', 'Ja'] },
  f23: { page: 'fragebogen2', type: 'one', q: 'Erfahrung mit Cannabis?', opts: ['Nein', 'Ja'] },
  f24: { page: 'fragebogen2', type: 'one', q: 'Ungewollte Nebenwirkungen?', opts: ['Nein', 'Ja'] },
  f25: { page: 'fragebogen2', type: 'many', q: 'Erwartete Behandlungsergebnisse', opts: ['Steigerung der Lebensqualität', 'Linderung von Symptomen', 'Verbesserung der Funktionalität', 'Verbesserung der Alltagsbewältigung', 'Verbesserung der Arbeitsfähigkeit', 'Erhalt und Teilhabe am sozialen Leben', 'Verringerung der Nebenwirkungen anderer Medikamente', 'Reduktion der Basismedikation'] },
};

// Prüft die Form der Antworten (nicht die medizinische Bewertung – die macht der mary.now-Server).
export function checkAnswers(a) {
  const errors = [];
  if (!a || typeof a !== 'object') return ['Antworten fehlen'];
  for (const [id, f] of Object.entries(FIELDS)) {
    const v = a[id];
    if (v == null || v === '') { if (!f.optional) errors.push(`${id} fehlt (${f.q})`); continue; }
    if (f.type === 'consent' && v !== true) errors.push(`${id}: Einwilligung nötig`);
    if (f.type === 'bool' && typeof v !== 'boolean') errors.push(`${id}: ja/nein erwartet`);
    if (f.type === 'one' && !f.opts.includes(v)) errors.push(`${id}: unbekannte Antwort „${v}“`);
    if (f.type === 'many' && (!Array.isArray(v) || !v.length || v.some(x => !f.opts.includes(x)))) errors.push(`${id}: Auswahl ungültig`);
    if (f.type === 'textOrNo' && (typeof v !== 'string' || v.length > 500 || (v !== 'Nein' && v.trim().length < 4))) errors.push(`${id}: „Nein“ oder mindestens 4 Zeichen`);
  }
  for (const k of Object.keys(a)) if (!FIELDS[k]) errors.push(`${k}: unbekanntes Feld`);
  return errors;
}
