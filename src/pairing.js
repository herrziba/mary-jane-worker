// Kopplung Gerät ↔ mary.now-Konto.
// Gerät holt einen 6-stelligen Code und zeigt ihn als QR-Code. Am Handy öffnet sich /koppeln,
// dort meldet man sich mit dem mary.now-Konto an (oder registriert sich mit SMS-Code).
// Genutzt werden nur die vorhandenen Aufrufe der mary.now-Website (/api/login, /api/register/...).
import crypto from 'node:crypto';
import { config } from './config.js';
import { MaryNowSession } from './marynow.js';
import { storeAccount } from './accounts.js';

const CODE_MINUTES = 10;
const codes = new Map(); // code → { device, expires, reg: MaryNowSession|null, tries }

export function startPairing(device, origin) {
  for (const [c, v] of codes) if (v.device === device || v.expires < Date.now()) codes.delete(c);
  let code;
  do { code = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); } while (codes.has(code));
  codes.set(code, { device, expires: Date.now() + CODE_MINUTES * 60e3, reg: null, tries: 0 });
  const base = config.publicUrl || origin;
  return { code, url: `${base}/koppeln?c=${code}`, expiresIn: CODE_MINUTES * 60 };
}

function take(code) {
  const v = codes.get(String(code || ''));
  if (!v || v.expires < Date.now()) { codes.delete(String(code)); throw Object.assign(new Error('Code abgelaufen oder ungültig. Bitte am Gerät neu starten.'), { code: 410 }); }
  if (++v.tries > 8) { codes.delete(String(code)); throw Object.assign(new Error('Zu viele Versuche. Bitte am Gerät neu starten.'), { code: 429 }); }
  return v;
}

const siteMsg = e => (e.data && (e.data.message || e.data.error)) || e.message;

async function finish(v, code, email, password, s) {
  const me = await s.me();
  if (!me || !me.user) throw Object.assign(new Error('Anmeldung nicht bestätigt.'), { code: 401 });
  storeAccount(v.device, { email, password, session: s, user: me.user });
  codes.delete(String(code));
  return { ok: true, name: [me.user.firstname, me.user.lastname].filter(Boolean).join(' ') };
}

export async function pairLogin({ code, email, password }) {
  const v = take(code);
  const s = new MaryNowSession(config.marynowBase);
  await s.start();
  try { await s.login(email, password); }
  catch (e) { throw Object.assign(new Error('E-Mail oder Passwort falsch.'), { code: 401, detail: siteMsg(e) }); }
  return finish(v, code, email, password, s);
}

export async function pairRegisterStart({ code, email, password, password2, phone }) {
  const v = take(code);
  const s = new MaryNowSession(config.marynowBase);
  await s.start();
  try { const r = await s.registerStart({ email, password, password2, phone }); v.reg = s; return { ok: true, phone: r && r.phone }; }
  catch (e) { throw Object.assign(new Error('Registrierung nicht möglich: ' + siteMsg(e)), { code: 422 }); }
}

export async function pairRegisterVerify({ code, email, password, password2, phone, sms }) {
  const v = take(code);
  if (!v.reg) throw Object.assign(new Error('Bitte zuerst den SMS-Code anfordern.'), { code: 409 });
  try { await v.reg.registerVerify({ email, password, password2, phone, code: sms }); }
  catch (e) { throw Object.assign(new Error('SMS-Code falsch: ' + siteMsg(e)), { code: 422 }); }
  return finish(v, code, email, password, v.reg);
}

export const PAIR_PAGE = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Gerät koppeln</title>
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;background:#efefef;color:#111}
main{max-width:420px;margin:0 auto;padding:28px 20px}h1{font-size:24px;margin:0 0 6px}p{margin:0 0 18px;color:#444}
.tabs{display:flex;gap:8px;margin-bottom:16px}.tabs button{flex:1}
label{display:block;font-size:13px;font-weight:600;margin:12px 0 4px}
input{width:100%;padding:12px;border:2px solid #111;border-radius:10px;font-size:16px;background:#fff}
button{padding:12px 14px;border:2px solid #111;border-radius:10px;background:#fff;font-weight:700;font-size:15px;cursor:pointer}
button.on,.go{background:#f4f20e;box-shadow:3px 3px 0 #111}.go{width:100%;margin-top:18px}
.msg{margin-top:14px;padding:12px;border-radius:10px;display:none}.err{display:block;background:#ffd9d6}.ok{display:block;background:#e3fbd0}
.code{font:700 14px ui-monospace,monospace;letter-spacing:2px;background:#111;color:#f4f20e;padding:4px 8px;border-radius:6px}
.hide{display:none}
</style></head><body><main>
<h1>Gerät koppeln</h1><p>Code <span class="code" id="cd"></span> · Melde dich mit deinem mary.now-Konto an. Danach kannst du am Gerät bestellen und vor Ort in der Apotheke bezahlen.</p>
<div class="tabs"><button id="tL" class="on" type="button">Anmelden</button><button id="tR" type="button">Registrieren</button></div>
<form id="fL"><label>E-Mail</label><input name="email" type="email" autocomplete="username" required>
<label>Passwort</label><input name="password" type="password" autocomplete="current-password" required>
<button class="go">Koppeln</button></form>
<form id="fR" class="hide"><label>E-Mail</label><input name="email" type="email" required>
<label>Passwort</label><input name="password" type="password" autocomplete="new-password" required>
<label>Passwort wiederholen</label><input name="password2" type="password" autocomplete="new-password" required>
<label>Handynummer (z. B. +49 163 …)</label><input name="phone" type="tel" required>
<div id="smsBox" class="hide"><label>SMS-Code</label><input name="sms" inputmode="numeric"></div>
<button class="go" id="rBtn">SMS-Code anfordern</button></form>
<div id="m" class="msg"></div>
<script>
const c=new URLSearchParams(location.search).get('c')||'';document.getElementById('cd').textContent=c||'—';
const m=document.getElementById('m');const say=(t,ok)=>{m.textContent=t;m.className='msg '+(ok?'ok':'err')};
const tab=r=>{fR.classList.toggle('hide',!r);fL.classList.toggle('hide',r);tR.classList.toggle('on',r);tL.classList.toggle('on',!r);m.className='msg'};
tL.onclick=()=>tab(false);tR.onclick=()=>tab(true);
async function post(p,d){const r=await fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:c,...d})});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Fehler');return j}
const done=j=>{say('Gekoppelt'+(j.name?' als '+j.name:'')+'. Du kannst diese Seite schließen – das Gerät ist bereit.',true);fL.remove();fR.remove();document.querySelector('.tabs').remove()};
fL.onsubmit=async e=>{e.preventDefault();try{done(await post('/koppeln/login',Object.fromEntries(new FormData(fL))))}catch(x){say(x.message)}};
let smsSent=false;
fR.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(fR));try{
 if(!smsSent){await post('/koppeln/register/start',d);smsSent=true;smsBox.classList.remove('hide');rBtn.textContent='Registrieren und koppeln';say('SMS-Code wurde gesendet.',true)}
 else done(await post('/koppeln/register/verify',d))}catch(x){say(x.message)}};
</script></main></body></html>`;
