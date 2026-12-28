// Verschlüsselt gespeicherte Konto-Zugangsdaten (AES-256-GCM). Schlüssel kommt aus SECRET_KEY.
import crypto from 'node:crypto';
import { config } from './config.js';

function key() {
  if (!config.secretKey || config.secretKey.length < 16) throw new Error('SECRET_KEY fehlt oder ist zu kurz (mind. 16 Zeichen)');
  return crypto.createHash('sha256').update(config.secretKey).digest();
}

export function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}

export function decrypt(str) {
  const [iv, tag, data] = str.split('.').map(s => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
}
