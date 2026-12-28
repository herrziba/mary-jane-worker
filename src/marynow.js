// Führt den Ablauf der mary.now-Website aus – mit denselben Aufrufen, die die Seite im Browser macht.
// Jede Anfrage bekommt eine eigene Sitzung (Cookies), wie ein eigener Browser-Tab.
export class MaryNowSession {
  constructor(base = 'https://mary.now', fetchImpl = fetch) {
    this.base = base.replace(/\/$/, '');
    this.fetch = fetchImpl;
    this.cookies = new Map();
    this.trace = []; // Protokoll aller Schritte (ohne Gesundheitsdaten)
  }

  _cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }

  _storeCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const c of list) { const [pair] = c.split(';'); const i = pair.indexOf('='); if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); }
  }

  async _req(path, { method = 'GET', json, form } = {}) {
    const headers = { 'User-Agent': 'mary-jane-worker/0.2', Accept: 'application/json, text/html' };
    if (this.cookies.size) headers.Cookie = this._cookieHeader();
    let body;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (form !== undefined) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(Object.entries(form).filter(([, v]) => v != null)).toString(); }
    const t0 = Date.now();
    let res;
    try { res = await this.fetch(this.base + path, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(path === '/api/checkout' ? 60000 : 25000) }); }
    catch (e) {
      this.trace.push({ step: `${method} ${path}`, status: 'timeout', ms: Date.now() - t0 });
      const err = new Error(`mary.now antwortet nicht (${method} ${path})`); err.status = 504; err.data = { error: 'timeout' }; throw err;
    }
    this._storeCookies(res);
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { /* HTML */ }
    this.trace.push({ step: `${method} ${path}`, status: res.status, ms: Date.now() - t0 });
    if (!res.ok && res.status !== 302) {
      const err = new Error(`mary.now ${method} ${path} → HTTP ${res.status}`);
      err.status = res.status; err.data = data; throw err;
    }
    return data;
  }

  start() { return this._req('/'); }
  searchAddress(q) { return this._req('/ajax_search_address?q=' + encodeURIComponent(q)); }
  pharmacies({ zip, lat, lon }) { return this._req('/api/pharmacies', { method: 'POST', form: { zip, lat, lon } }); }
  category(id) { return this._req('/api/category/' + encodeURIComponent(id)); }
  questionnaire(payload) { return this._req('/api/questionnaire', { method: 'POST', json: payload }); }
  me() { return this._req('/api/me'); }
  login(email, password) { return this._req('/api/login', { method: 'POST', json: { email, password } }); }
  registerStart(d) { return this._req('/api/register/start', { method: 'POST', json: d }); }
  registerVerify(d) { return this._req('/api/register/verify', { method: 'POST', json: d }); }

  // Sitzung speichern/wiederherstellen (Cookies)
  exportCookies() { return Object.fromEntries(this.cookies); }
  importCookies(obj) { this.cookies = new Map(Object.entries(obj || {})); return this; }
  coupon(code) { return this._req('/api/coupon', { method: 'POST', json: { code } }); }
  checkout(payload) { return this._req('/api/checkout', { method: 'POST', json: payload }); }
}

// Liste der Apotheken aus der Antwort von /api/pharmacies herauslösen (Form tolerant behandeln).
export function pharmacyList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.pharmacies)) return data.pharmacies;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}
