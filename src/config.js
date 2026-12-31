// Alle Einstellungen kommen aus Umgebungsvariablen (auf Railway unter "Variables").
const env = process.env;

export const config = {
  port: Number(env.PORT || 8080),
  // Trockenlauf: Bestellungen werden nur zusammengebaut und protokolliert, nie abgeschickt.
  dryRun: env.DRY_RUN !== 'false',
  // Die mary.now-Website, deren Ablauf der Worker ausführt.
  marynowBase: (env.MARYNOW_BASE || 'https://mary.now').replace(/\/$/, ''),
  // Echte Bestellungen nur, wenn DRY_RUN=false UND CONFIRM_REAL_ORDERS=JA gesetzt sind.
  realOrdersConfirmed: env.CONFIRM_REAL_ORDERS === 'JA',
  // Öffentliche Adresse des Workers (für den QR-Code zur Kopplung), z. B. https://mary-jane-worker.up.railway.app
  publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''),
  // Schlüssel zum Verschlüsseln der gespeicherten Konto-Zugangsdaten (langer Zufallswert, nie ändern)
  secretKey: env.SECRET_KEY || '',
  // Wie oft der Rezept-Status (signed) in Sleekshop abgefragt wird (Minuten)
  statusEveryMinutes: Number(env.STATUS_EVERY_MINUTES || 15),
  // Code, der an der Kasse eingegeben wird.
  checkoutCode: env.CHECKOUT_CODE || 'NOW',
  // Geräte-Schlüssel, durch Komma getrennt. Jedes Gerät schickt seinen im Header "X-Device-Key".
  deviceKeys: (env.DEVICE_KEYS || 'test-device-key').split(',').map(s => s.trim()).filter(Boolean),
  // Wo der Worker seine Daten ablegt (auf Railway ein Volume einhängen, z. B. /data).
  dataDir: env.DATA_DIR || './data',
  retentionDays: Number(env.RETENTION_DAYS || 7), // Anfragen nach so vielen Tagen löschen
  // Wie lange die ärztliche Prüfung in der Simulation dauert (Minuten).
  dailyLimit: Number(env.DAILY_LIMIT || 3),
  reviewMinutes: Number(env.REVIEW_MINUTES || 20),
  // BfArM-Abgleich alle N Stunden.
  bfarmEveryHours: Number(env.BFARM_EVERY_HOURS || 48),
  bfarmUrl: env.BFARM_URL || 'https://www2.bfarm.de/PZN/PZN.txt',
  // Sleekshop (nur lesen im Trockenlauf). Ohne Zugangsdaten nutzt der Worker die Demo-Daten.
  sleekshop: {
    url: (env.SLEEKSHOP_URL || 'https://marynow.sleekshop.net/srv/service/'),
    licenceUsername: env.SLEEKSHOP_LICENCE_USERNAME || '',
    licencePassword: env.SLEEKSHOP_LICENCE_PASSWORD || '',
  },
  // Regeln von mary.now
  rules: { maxG: 60, maxProducts: 3, minAge: 21, maxOpen: 0 /* 0 = kein Limit */ },
};
