// Sehr einfacher Datei-Speicher (JSON). Reicht für Test und erste Geräte.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const file = name => path.join(config.dataDir, name + '.json');

export function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}

export function save(name, data) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = file(name) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file(name));
}
