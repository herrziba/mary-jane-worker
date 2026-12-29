// Nachbau der mary.now-Endpunkte für lokale Tests (Antwortformen wie die echte Website, Stand 28.12.2026).
import http from 'node:http';

export const PHARMACIES = [
  { id: 62, name: 'Apotheke am Neuen Pferdemarkt', street: 'Neuer Pferdemarkt 12', zip: '20359', city: 'Hamburg', distance: 1.4, express: false, pickup: true, isOpen: true, openingToday: '8:00-20:00', onlyCash: false, orgId: 'org_19413992', productCategory: '44', permalink: 'pharmacy-apothekeamneuenpferdemarkt-2920' },
  { id: 974, name: 'Europa Apotheke Hamburg', street: 'Musterstraße 1', zip: '20095', city: 'Hamburg', distance: 3.5, express: false, pickup: true, isOpen: true, openingToday: '8:00-20:00', onlyCash: false, productCategory: '97' },
  { id: 340, name: 'HafenCity Apotheke', street: 'Musterstraße 2', zip: '20457', city: 'Hamburg', distance: 4, express: false, pickup: true, isOpen: true, openingToday: '8:00-20:00', onlyCash: false, productCategory: '34' },
];
export const PRODUCTS = {
  44: [
    { type: 'product', id: 2577, name: 'Sitka Legends 24/1 WHG', shortDescription: 'White Hot Guava<br>Guava Gelato x White Fire OG<br>24 % THC – 1 % CBD<br><br>Hybrid', price: 17.97, size: 3, unit: 'g', stock: 31, stockActive: true, prio: 150 },
    { type: 'product', id: 2600, name: 'Vasco PR 27/1', shortDescription: 'Pave Runtz<br>27 % THC – 1 % CBD', price: 39.5, size: 5, unit: 'g', stock: 2, stockActive: true, prio: 100 },
    { type: 'banner', id: 9, image: 'x.jpg' },
  ],
};

export function startMock(port = 0) {
  const state = { sessions: new Map(), calls: [], orders: [], signed: new Set(), sms: new Map(),
    users: new Map([['kunde@example.com', { password: 'geheim123', firstname: 'Test', lastname: 'Kunde', email: 'kunde@example.com', phone: '+49 160 0000000', birthday: '01.01.1990' }]]) };
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = ''; for await (const c of req) body += c;
    const json = () => { try { return JSON.parse(body || '{}'); } catch { return {}; } };
    const sid = (/(?:^|; )sid=([^;]+)/.exec(req.headers.cookie || '') || [])[1];
    const sess = sid && state.sessions.get(sid);
    const send = (code, data, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(data)); };
    state.calls.push(`${req.method} ${url.pathname}`);

    if (url.pathname === '/') {
      const id = Math.random().toString(36).slice(2); state.sessions.set(id, { cart: null, coupon: false });
      res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': `sid=${id}; Path=/; HttpOnly` }); return res.end('<html>mary.now</html>');
    }
    if (url.pathname === '/ajax_search_address') return send(200, [{ lat: '53.556', lon: '9.944', display_name: url.searchParams.get('q'), address: {} }]);
    if (url.pathname === '/api/pharmacies' && req.method === 'POST') {
      const f = new URLSearchParams(body);
      return send(200, { error: null, pharmacies: f.get('zip')?.startsWith('2') ? PHARMACIES : [], delivery: null });
    }
    let m;
    if ((m = /^\/api\/category\/(\w+)$/.exec(url.pathname))) return send(200, { items: PRODUCTS[m[1]] || [] });

    // Sleekshop-API (für den Rezept-Status)
    if (url.pathname === '/srv/service/' && req.method === 'POST') {
      const f = new URLSearchParams(body);
      if (f.get('licence_username') !== 'lic' || f.get('licence_password') !== 'pw') return send(200, { object: 'error', message: 'auth' });
      if (f.get('request') === 'get_content_details') {
        const cid = Number(f.get('id_content'));
        return send(200, { object: 'content', id: cid, class: 'pharmacy', attributes: { cannaflow_id: { value: cid === 340 ? 'OOWYBXB45' : '' }, cannaleo_id: { value: '' } } });
      }
      const id = Number(f.get('id_order'));
      const attrs = { pharma_id: { name: 'pharma_id', value: '62' } };
      if (state.signed.has(id)) attrs.signed = { name: 'signed', value: 'true' };
      return send(200, { object: 'order', id, order_number: id + 1, attributes: attrs });
    }

    if (!sess) return send(401, { error: 'no_session' });
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const { email, password } = json(); const u = state.users.get(email);
      if (!u || u.password !== password) return send(401, { error: 'invalid_login' });
      sess.user = email; return send(200, { ok: true });
    }
    if (url.pathname === '/api/register/start' && req.method === 'POST') {
      const d = json(); if (!d.email || d.password !== d.password2 || !d.phone) return send(400, { error: 'invalid_input' });
      state.sms.set(d.email, '123456'); return send(200, { phone: d.phone });
    }
    if (url.pathname === '/api/register/verify' && req.method === 'POST') {
      const d = json(); if (state.sms.get(d.email) !== d.code) return send(400, { error: 'invalid_code' });
      state.users.set(d.email, { password: d.password, email: d.email, phone: d.phone, firstname: '', lastname: '', birthday: '' });
      sess.user = d.email; return send(200, { ok: true });
    }
    const user = sess.user ? (({ password, ...u }) => u)(state.users.get(sess.user)) : null;
    if (url.pathname === '/api/questionnaire' && req.method === 'POST') {
      const q = json();
      const a = q.answers || {};
      if (a.f3 !== true) return send(400, { error: 'invalid_answers', fields: ['f3'] });
      const bad = ['f19', 'f20', 'f21', 'f22', 'f24'].filter(k => a[k] === 'Ja');
      if (a.f11 === 'kleiner als 5') bad.push('f11');
      if (bad.length) return send(400, { error: 'treatment_not_possible', fields: bad });
      const ph = PHARMACIES.find(p => p.id === Number(q.pharmacyId));
      if (!ph) return send(400, { error: 'invalid_pharmacy' });
      const list = PRODUCTS[ph.productCategory] || [];
      let sum = 9; // Kaution
      for (const it of q.products || []) {
        const p = list.find(x => x.id === Number(it.productId));
        if (!p || it.grams / 5 > p.stock) return send(400, { error: 'product_not_available' });
        sum += (p.price / p.size) * it.grams;
      }
      sess.cart = { sum: sum.toFixed(2), items: q.products }; sess.answers = a;
      return send(200, { ok: true });
    }
    if (url.pathname === '/api/coupon' && req.method === 'POST') {
      if (json().code !== 'NOW') return send(400, { error: 'invalid_coupon' });
      if (sess.coupon && state.strictCoupon) return send(422, { error: 'coupon_already_used' });
      if (sess.cart && !sess.coupon) { sess.cart.sum = (parseFloat(sess.cart.sum) - 9).toFixed(2); sess.coupon = true; }
      return send(200, { user, cart: sess.cart, hasCoupon: sess.coupon, canPayOnSite: !!user && sess.coupon });
    }
    if (url.pathname === '/api/me') return send(200, { user, cart: sess.cart, hasCoupon: sess.coupon, canPayOnSite: !!user && sess.coupon });
    if (url.pathname === '/api/checkout' && req.method === 'POST') {
      const c = json();
      if (!sess.cart) return send(400, { error: 'questionnaire_missing' });
      if (!c.firstname || !c.zip) return send(400, { error: 'invalid_input', fields: ['firstname'] });
      if (c.payment === 'onsite' && !user) return send(400, { error: 'invalid_payment' });
      const orderId = 50000 + state.orders.length + 1; state.orders.push({ orderId, ...c, cart: sess.cart });
      return send(200, { orderId, redirect: null });
    }
    return send(404, { error: 'not_found' });
  });
  return new Promise(r => srv.listen(port, '127.0.0.1', () => r({ srv, state, url: `http://127.0.0.1:${srv.address().port}` })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startMock(Number(process.env.PORT || 8090)).then(m => console.log('mary.now-Testumgebung läuft auf', m.url));
}
