'use strict';
// A tiny .env reader/writer, written by hand to avoid an external package (dotenv).

const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, '..', '.env');

function parse(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/** Reads the .env file; never overrides values already set in process.env. */
function loadEnv(file = DEFAULT_FILE) {
  if (!fs.existsSync(file)) return {};
  const values = parse(fs.readFileSync(file, 'utf8'));
  for (const [key, value] of Object.entries(values)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return values;
}

/** Updates a single key in .env (appends it if missing). */
function saveEnvValue(key, value, file = DEFAULT_FILE) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((l) => l.trim().startsWith(key + '='));
  if (index >= 0) lines[index] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
  fs.writeFileSync(file, lines.join('\n').replace(/\n*$/, '\n'));
}

module.exports = { loadEnv, saveEnvValue, parse };
