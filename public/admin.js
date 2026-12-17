'use strict';
// Admin panel: registration list, search/filter, attendance toggle, delete.

const $ = (id) => document.getElementById(id);
const state = { key: '', registrations: [], events: [] };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The password is remembered only while this tab stays open.
function remember(key) {
  try { sessionStorage.setItem('adminKey', key); } catch { /* storage may be unavailable */ }
}
function recall() {
  try { return sessionStorage.getItem('adminKey') || ''; } catch { return ''; }
}
function forget() {
  try { sessionStorage.removeItem('adminKey'); } catch { /* ignore */ }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'x-admin-key': state.key, ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong.');
    error.status = response.status;
    throw error;
  }
  return data;
}

const eventTitle = (id) => state.events.find((e) => e.id === id)?.title || id;

function formatDate(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function renderSummary() {
  const total = state.registrations.length;
  const attended = state.registrations.filter((r) => r.attended).length;
  $('stat-total').textContent = total;
  $('stat-attended').textContent = attended;
  $('stat-rate').textContent = (total ? Math.round((attended / total) * 100) : 0) + '%';

  const capacity = $('capacity');
  capacity.replaceChildren();
  for (const event of state.events) {
    const row = el('div', 'row');
    const bar = document.createElement('progress');
    bar.max = event.capacity;
    bar.value = Math.min(event.registered, event.capacity);
    bar.setAttribute('aria-label', `${event.title} capacity used`);
    row.append(el('div', '', event.title), bar, el('div', 'count', `${event.registered} / ${event.capacity}`));
    capacity.append(row);
  }
}

function renderFilter() {
  const select = $('event-filter');
  const current = select.value;
  select.replaceChildren(new Option('All events', ''));
  for (const event of state.events) select.append(new Option(event.title, event.id));
  select.value = current;
}

function renderRows() {
  const term = $('search').value.trim().toLowerCase();
  const eventId = $('event-filter').value;
  const visible = state.registrations.filter((r) => {
    if (eventId && r.event !== eventId) return false;
    if (!term) return true;
    return [r.name, r.email, r.department].some((v) => String(v).toLowerCase().includes(term));
  });

  const body = $('rows');
  body.replaceChildren();
  for (const r of visible) {
    const tr = document.createElement('tr');

    const who = el('td');
    who.append(el('div', '', r.name), el('div', 'sub', r.email));
    if (r.note) who.append(el('div', 'sub', 'Note: ' + r.note));

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = r.attended;
    check.setAttribute('aria-label', `${r.name} attended`);
    check.addEventListener('change', () => toggleAttended(r, check));
    const checkCell = el('td', 'center');
    checkCell.append(check);

    // Deleting takes two clicks: the first one asks "Are you sure?", the second deletes.
    const del = el('button', 'ghost danger', 'Delete');
    del.type = 'button';
    del.addEventListener('click', () => {
      if (!del.classList.contains('armed')) {
        del.classList.add('armed');
        del.textContent = 'Are you sure?';
        setTimeout(() => { del.classList.remove('armed'); del.textContent = 'Delete'; }, 3000);
        return;
      }
      removeRegistration(r, del);
    });
    const delCell = el('td');
    delCell.append(del);

    tr.append(who, el('td', '', r.department), el('td', '', eventTitle(r.event)), el('td', '', formatDate(r.createdAt)), checkCell, delCell);
    body.append(tr);
  }
  $('empty').classList.toggle('hidden', visible.length > 0);
}

async function load() {
  $('panel-error').textContent = '';
  const data = await api('/api/registrations');
  state.registrations = data.registrations;
  state.events = data.events;
  renderSummary();
  renderFilter();
  renderRows();
}

async function toggleAttended(registration, checkbox) {
  checkbox.disabled = true;
  try {
    await api(`/api/registrations/${registration.id}`, { method: 'PATCH', body: JSON.stringify({ attended: checkbox.checked }) });
    registration.attended = checkbox.checked;
    renderSummary();
  } catch (err) {
    checkbox.checked = !checkbox.checked;
    $('panel-error').textContent = err.message;
  } finally {
    checkbox.disabled = false;
  }
}

async function removeRegistration(registration, button) {
  button.disabled = true;
  try {
    await api(`/api/registrations/${registration.id}`, { method: 'DELETE' });
    await load();
  } catch (err) {
    button.disabled = false;
    $('panel-error').textContent = err.message;
  }
}

async function enter(key) {
  state.key = key;
  try {
    await load();
    remember(key);
    $('login').classList.add('hidden');
    $('panel').classList.remove('hidden');
  } catch (err) {
    forget();
    $('login-error').textContent = err.message;
  }
}

$('login').addEventListener('submit', (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  enter($('key').value);
});
$('search').addEventListener('input', renderRows);
$('event-filter').addEventListener('change', renderRows);
$('refresh').addEventListener('click', () => load().catch((err) => { $('panel-error').textContent = err.message; }));

fetch('/api/status')
  .then((r) => r.json())
  .then(({ mode }) => {
    $('mode').textContent = mode === 'retable' ? 'Connected to Retable' : 'Demo mode';
    $('mode').classList.toggle('live', mode === 'retable');
  })
  .catch(() => { $('mode').textContent = 'Server unreachable'; });

const saved = recall();
if (saved) enter(saved);
