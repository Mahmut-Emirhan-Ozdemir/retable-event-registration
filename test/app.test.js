'use strict';
// Run with:  npm test
// Exercises the client, the setup script and the app end to end against a fake Retable server.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { RetableClient, RetableError } = require('../lib/retable');
const { RetableStore, MemoryStore, FIELDS } = require('../lib/store');
const { runSetup } = require('../scripts/setup');
const { createApp } = require('../server');
const { createFakeRetable } = require('./fake-retable');

const EVENTS = [
  { id: 'workshop', title: 'Workshop', date: '2027-02-18', location: 'B-204', capacity: 2 },
  { id: 'talk', title: 'Talk', date: '2027-03-20', location: 'Hall', capacity: 50 },
];
const ADMIN_KEY = 'secret-key';

let fake, client, retableId, app, base;

const call = async (method, path, { body, admin } = {}) => {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(admin ? { 'x-admin-key': ADMIN_KEY } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
};
const person = (n, event = 'workshop') => ({
  name: `Test Person ${n}`, email: `person${n}@example.edu`, department: 'Computer Engineering', event,
});

before(async () => {
  fake = createFakeRetable();
  const baseUrl = await fake.start();
  client = new RetableClient({ apiKey: fake.apiKey, baseUrl, minIntervalMs: 0 });

  ({ retableId } = await runSetup({ client, retableId: null, log: () => {} }));
  const store = new RetableStore(client, retableId, { cacheMs: 0, events: EVENTS });
  await store.init();

  app = createApp({ store, events: EVENTS, adminKey: ADMIN_KEY });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.address().port}`;
});

after(async () => {
  await new Promise((resolve) => app.close(resolve));
  await fake.stop();
});

test('setup: creates the workspace, project, table and columns', () => {
  assert.equal(fake.db.workspaces.length, 1);
  assert.equal(fake.db.projects[0].name, 'Event Registration');
  const titles = fake.db.retables[0].columns.map((c) => c.title);
  for (const field of Object.values(FIELDS)) assert.ok(titles.includes(field.title), `missing column: ${field.title}`);
});

test('setup: running it twice does not create duplicates', async () => {
  const again = await runSetup({ client, retableId: null, log: () => {} });
  assert.equal(again.retableId, retableId);
  assert.equal(fake.db.projects.length, 1);
  assert.equal(fake.db.retables[0].columns.length, Object.keys(FIELDS).length + 1); // +1: default column
});

test('client: a wrong API key raises a 401 RetableError', async () => {
  const bad = new RetableClient({ apiKey: 'wrong', baseUrl: client.baseUrl, minIntervalMs: 0 });
  await assert.rejects(bad.listWorkspaces(), (err) => err instanceof RetableError && err.status === 401);
});

test('client: request bodies match the documented shape', async () => {
  const { data } = await call('POST', '/api/registrations', { body: person(1) });
  const insert = fake.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/data')).pop();
  assert.ok(Array.isArray(insert.body.data[0].columns));
  assert.deepEqual(Object.keys(insert.body.data[0].columns[0]), ['column_id', 'cell_value']);
  // Retable stores the readable event title, not the internal id.
  assert.ok(insert.body.data[0].columns.some((c) => c.cell_value === 'Workshop'));

  await call('PATCH', `/api/registrations/${data.registration.id}`, { body: { attended: true }, admin: true });
  const update = fake.calls.filter((c) => c.method === 'PUT').pop();
  assert.equal(update.body.rows[0].row_id, data.registration.id);
  assert.deepEqual(Object.keys(update.body.rows[0].columns[0]), ['column_id', 'update_cell_value']);
});

test('registration: invalid input is rejected', async () => {
  assert.equal((await call('POST', '/api/registrations', { body: { ...person(9), email: 'not-an-email' } })).status, 400);
  assert.equal((await call('POST', '/api/registrations', { body: { ...person(9), name: 'A' } })).status, 400);
  assert.equal((await call('POST', '/api/registrations', { body: { ...person(9), event: 'missing' } })).status, 400);
});

test('registration: the same email cannot register twice for one event, but can for another', async () => {
  const repeat = await call('POST', '/api/registrations', { body: { ...person(1), email: 'PERSON1@example.edu' } });
  assert.equal(repeat.status, 409);
  const other = await call('POST', '/api/registrations', { body: person(1, 'talk') });
  assert.equal(other.status, 201);
});

test('registration: a full event accepts no more registrations', async () => {
  assert.equal((await call('POST', '/api/registrations', { body: person(2) })).status, 201);
  const full = await call('POST', '/api/registrations', { body: person(3) });
  assert.equal(full.status, 409);
  const { data } = await call('GET', '/api/events');
  assert.equal(data.events.find((e) => e.id === 'workshop').remaining, 0);
});

test('admin: no access without the password; list, attendance and delete work', async () => {
  assert.equal((await call('GET', '/api/registrations')).status, 401);

  const list = await call('GET', '/api/registrations', { admin: true });
  assert.equal(list.status, 200);
  assert.equal(list.data.stats.total, 3);
  assert.equal(list.data.stats.attended, 1);
  const first = list.data.registrations.find((r) => r.email === 'person1@example.edu' && r.event === 'workshop');
  assert.equal(first.attended, true);
  assert.equal(first.name, 'Test Person 1');

  assert.equal((await call('DELETE', `/api/registrations/${first.id}`, { admin: true })).status, 200);
  assert.equal((await call('DELETE', `/api/registrations/${first.id}`, { admin: true })).status, 404);
  assert.equal((await call('GET', '/api/registrations', { admin: true })).data.stats.total, 2);
});

test('static files: cannot escape the public folder', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/admin')).status, 200);
  const escape = await fetch(base + '/..%2f..%2fpackage.json');
  assert.notEqual(escape.status, 200);
});

test('demo mode: MemoryStore works through the same interface', async () => {
  const store = new MemoryStore();
  const saved = await store.add({ name: 'Test', email: 't@example.edu', department: 'X', event: 'workshop' });
  assert.equal((await store.findByEmail('T@example.edu')).length, 1);
  assert.equal(await store.setAttended(saved.id, true), true);
  assert.equal((await store.list())[0].attended, true);
  assert.equal(await store.remove(saved.id), true);
  assert.equal((await store.list()).length, 0);
});
