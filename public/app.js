'use strict';
// Registration form. Talks to the server's /api endpoints.

const $ = (id) => document.getElementById(id);
const form = $('form');
const eventsBox = $('events');
const errorBox = $('error');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Safe element creation: text goes in through textContent (guards against XSS).
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function renderEvents(events, selectedId) {
  const legend = eventsBox.querySelector('legend');
  eventsBox.replaceChildren(legend);

  for (const event of events) {
    const full = event.remaining === 0;
    const label = el('label', 'event');

    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'event';
    input.value = event.id;
    input.required = true;
    input.disabled = full;
    input.checked = !full && event.id === selectedId;

    const [, month, day] = event.date.split('-').map(Number);
    const date = el('div', 'date');
    date.append(el('b', '', String(day)), el('span', '', MONTHS[month - 1]));

    const info = el('div');
    info.append(el('div', 'title', event.title), el('div', 'where', event.location));

    const seats = el('div', 'seats');
    const left = event.remaining === 1 ? ' seat left' : ' seats left';
    seats.append(el('b', '', full ? 'Full' : String(event.remaining)), document.createTextNode(full ? '' : left));

    const box = el('div', 'box');
    box.append(date, info, seats);
    label.append(input, box);
    eventsBox.append(label);
  }
}

async function loadEvents() {
  const selected = form.querySelector('input[name="event"]:checked');
  try {
    const { events } = await api('/api/events');
    renderEvents(events, selected ? selected.value : null);
  } catch (err) {
    eventsBox.append(el('p', 'msg error', err.message));
  }
}

async function loadStatus() {
  const badge = $('mode');
  try {
    const { mode } = await api('/api/status');
    badge.textContent = mode === 'retable' ? 'Connected to Retable' : 'Demo mode';
    badge.classList.toggle('live', mode === 'retable');
    $('storage').textContent = mode === 'retable'
      ? 'Data is stored in Retable.'
      : 'Demo mode: data is kept in memory temporarily.';
  } catch {
    badge.textContent = 'Server unreachable';
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.textContent = '';

  const data = Object.fromEntries(new FormData(form));
  if (!data.event) {
    errorBox.textContent = 'Choose an event.';
    return;
  }

  const button = $('submit');
  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    const { registration } = await api('/api/registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    $('done-text').textContent = `${registration.name}, you are registered for "${registration.event}".`;
    form.classList.add('hidden');
    $('done').classList.remove('hidden');
    $('again').focus();
  } catch (err) {
    errorBox.textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Register';
  }
});

$('again').addEventListener('click', () => {
  form.reset();
  $('done').classList.add('hidden');
  form.classList.remove('hidden');
  loadEvents();
});

loadStatus();
loadEvents();
