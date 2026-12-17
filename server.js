'use strict';
// Event Registration - server.
// No external packages: only Node.js built-in modules are used.
//
// Architecture:  browser  ->  this server (/api/...)  ->  Retable API
// The API key lives only on the server; it is never sent to the browser.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { loadEnv } = require('./lib/env');
const { RetableClient, RetableError } = require('./lib/retable');
const { RetableStore, MemoryStore, DEMO_SEED } = require('./lib/store');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_ADMIN_KEY = 'change-me';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_BODY_BYTES = 10 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'The request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Invalid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

// Constant-time comparison to guard against timing attacks.
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Validates the submitted form data; throws HttpError on failure. */
function validateRegistration(input, events) {
  const registration = {
    name: cleanText(input.name, 80),
    email: cleanText(input.email, 120).toLowerCase(),
    department: cleanText(input.department, 80),
    event: cleanText(input.event, 60),
    note: cleanText(input.note, 300),
  };
  if (registration.name.length < 3) throw new HttpError(400, 'Full name must be at least 3 characters.');
  if (!EMAIL_RE.test(registration.email)) throw new HttpError(400, 'Enter a valid email address.');
  if (!registration.department) throw new HttpError(400, 'Department is required.');
  if (!events.some((e) => e.id === registration.event)) throw new HttpError(400, 'Choose a valid event.');
  return registration;
}

function withCounts(events, registrations) {
  return events.map((event) => {
    const registered = registrations.filter((r) => r.event === event.id).length;
    return { ...event, registered, remaining: Math.max(0, event.capacity - registered) };
  });
}

function serveStatic(req, res, pathname) {
  const routes = { '/': '/index.html', '/admin': '/admin.html' };
  const relative = routes[pathname] || pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  // Block attempts to escape the public folder (../).
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'Forbidden.' });

  fs.readFile(filePath, (err, content) => {
    if (err) return sendJson(res, 404, { error: 'Page not found.' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'",
      'Referrer-Policy': 'no-referrer',
    });
    res.end(content);
  });
}

/**
 * Builds the app. Dependencies are passed in so tests can supply
 * a different store or event list.
 */
function createApp({ store, events, adminKey }) {
  const requireAdmin = (req) => {
    const given = req.headers['x-admin-key'];
    if (!given || !safeEqual(given, adminKey)) throw new HttpError(401, 'Incorrect admin password.');
  };

  async function handleApi(req, res, pathname) {
    const method = req.method;

    if (method === 'GET' && pathname === '/api/status') {
      return sendJson(res, 200, { mode: store.mode });
    }

    if (method === 'GET' && pathname === '/api/events') {
      const registrations = await store.list();
      return sendJson(res, 200, { events: withCounts(events, registrations) });
    }

    if (method === 'POST' && pathname === '/api/registrations') {
      const registration = validateRegistration(await readJsonBody(req), events);
      const event = events.find((e) => e.id === registration.event);

      const sameEmail = await store.findByEmail(registration.email);
      if (sameEmail.some((r) => r.event === registration.event)) {
        throw new HttpError(409, 'This email is already registered for this event.');
      }
      const all = await store.list();
      if (all.filter((r) => r.event === event.id).length >= event.capacity) {
        throw new HttpError(409, 'This event is full.');
      }

      const saved = await store.add(registration);
      return sendJson(res, 201, { registration: { id: saved.id, name: saved.name, event: event.title } });
    }

    if (method === 'GET' && pathname === '/api/registrations') {
      requireAdmin(req);
      const registrations = await store.list();
      return sendJson(res, 200, {
        registrations,
        events: withCounts(events, registrations),
        stats: {
          total: registrations.length,
          attended: registrations.filter((r) => r.attended).length,
        },
      });
    }

    const match = pathname.match(/^\/api\/registrations\/(\d+)$/);
    if (match && method === 'PATCH') {
      requireAdmin(req);
      const body = await readJsonBody(req);
      if (typeof body.attended !== 'boolean') throw new HttpError(400, '"attended" must be true or false.');
      const ok = await store.setAttended(Number(match[1]), body.attended);
      if (!ok) throw new HttpError(404, 'Registration not found.');
      return sendJson(res, 200, { ok: true });
    }
    if (match && method === 'DELETE') {
      requireAdmin(req);
      const ok = await store.remove(Number(match[1]));
      if (!ok) throw new HttpError(404, 'Registration not found.');
      return sendJson(res, 200, { ok: true });
    }

    throw new HttpError(404, 'No such API route.');
  }

  return http.createServer(async (req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return sendJson(res, 400, { error: 'Invalid URL.' });
    }

    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
      return serveStatic(req, res, pathname);
    }

    try {
      await handleApi(req, res, pathname);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      if (err instanceof RetableError) {
        console.error('[retable]', err.status, err.message, err.body ?? '');
        return sendJson(res, 502, { error: 'There was a problem talking to Retable: ' + err.message });
      }
      console.error(err);
      return sendJson(res, 500, { error: 'An unexpected error occurred.' });
    }
  });
}

async function main() {
  loadEnv();
  const events = JSON.parse(fs.readFileSync(path.join(__dirname, 'events.json'), 'utf8'));
  const port = Number(process.env.PORT) || 3000;
  const adminKey = process.env.ADMIN_KEY || DEFAULT_ADMIN_KEY;

  let store;
  if (process.env.RETABLE_API_KEY && process.env.RETABLE_ID) {
    const client = new RetableClient({
      apiKey: process.env.RETABLE_API_KEY,
      baseUrl: process.env.RETABLE_BASE_URL || undefined,
    });
    store = new RetableStore(client, process.env.RETABLE_ID, { events });
    await store.init();
    console.log(`Connected to Retable: table "${store.title}"`);
  } else {
    store = new MemoryStore(DEMO_SEED);
    console.log('DEMO mode: RETABLE_API_KEY / RETABLE_ID are not set, data is kept in memory.');
  }
  if (adminKey === DEFAULT_ADMIN_KEY) console.log('Warning: ADMIN_KEY is still the default. Set your own in .env.');

  createApp({ store, events, adminKey }).listen(port, () => {
    console.log(`Registration form:  http://localhost:${port}`);
    console.log(`Admin panel:        http://localhost:${port}/admin`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Failed to start:', err.message);
    process.exit(1);
  });
}

module.exports = { createApp, validateRegistration };
