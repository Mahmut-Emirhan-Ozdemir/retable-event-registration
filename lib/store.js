'use strict';
// Data layer. The server only knows this interface:
//   init(), list(), findByEmail(email), add(registration), setAttended(id, bool), remove(id)
// It has two implementations: RetableStore (real) and MemoryStore (demo mode).

// App field name -> Retable column
const FIELDS = {
  name: { title: 'Full Name', type: 'text' },
  email: { title: 'Email', type: 'email' },
  department: { title: 'Department', type: 'text' },
  event: { title: 'Event', type: 'text' },
  note: { title: 'Note', type: 'text' },
  attended: { title: 'Attended', type: 'checkbox' },
};

const isChecked = (value) => value === true || value === 1 || value === 'true' || value === '1';

class RetableStore {
  /**
   * @param {object[]} [options.events] When given, the "Event" cell stores the event's
   *   title instead of its id, so the table reads better inside Retable.
   */
  constructor(client, retableId, { cacheMs = 3000, events = [] } = {}) {
    this.mode = 'retable';
    this.titleById = new Map(events.map((e) => [e.id, e.title]));
    this.idByTitle = new Map(events.map((e) => [e.title, e.id]));
    this.client = client;
    this.retableId = retableId;
    this.cacheMs = cacheMs;
    this.columnIds = {}; // field name -> column_id
    this._cache = null;
    this._cacheAt = 0;
  }

  /** Reads the table's columns and maps them to field names. */
  async init() {
    const retable = await this.client.getRetable(this.retableId);
    const columns = retable?.columns ?? [];
    const missing = [];
    for (const [key, field] of Object.entries(FIELDS)) {
      const column = columns.find((c) => c.title === field.title);
      if (column) this.columnIds[key] = column.column_id;
      else missing.push(field.title);
    }
    if (missing.length) {
      throw new Error(`The table is missing these columns: ${missing.join(', ')}. Run "npm run setup" first.`);
    }
    this.title = retable.title;
  }

  // Converts a Retable row into the plain object the app works with.
  _fromRow(row) {
    const byId = new Map((row.columns ?? []).map((c) => [c.column_id, c.cell_value]));
    const get = (key) => byId.get(this.columnIds[key]);
    return {
      id: row.row_id,
      name: get('name') ?? '',
      email: get('email') ?? '',
      department: get('department') ?? '',
      event: this.idByTitle.get(get('event')) ?? get('event') ?? '',
      note: get('note') ?? '',
      attended: isChecked(get('attended')),
      createdAt: row.created_at ?? null,
    };
  }

  _invalidate() {
    this._cache = null;
  }

  async list() {
    // Short-lived cache so a page refresh does not always hit the API.
    if (this._cache && Date.now() - this._cacheAt < this.cacheMs) return this._cache;
    const rows = await this.client.getRows(this.retableId);
    this._cache = rows.map((row) => this._fromRow(row)).filter((r) => r.name || r.email);
    this._cacheAt = Date.now();
    return this._cache;
  }

  /** Finds registrations by email. Tries the search endpoint first, then falls back to filtering the full list. */
  async findByEmail(email) {
    const wanted = email.toLowerCase();
    let candidates;
    try {
      const rows = await this.client.searchRows(this.retableId, this.columnIds.email, email);
      candidates = rows.map((row) => this._fromRow(row));
    } catch {
      candidates = await this.list();
    }
    return candidates.filter((r) => String(r.email).toLowerCase() === wanted);
  }

  async add(registration) {
    const values = {
      ...registration,
      event: this.titleById.get(registration.event) ?? registration.event,
      attended: false,
    };
    const cells = Object.keys(FIELDS).map((key) => ({
      column_id: this.columnIds[key],
      cell_value: values[key] ?? '',
    }));
    const row = await this.client.insertRow(this.retableId, cells);
    this._invalidate();
    return { ...registration, attended: false, id: row?.row_id ?? null, createdAt: row?.created_at ?? new Date().toISOString() };
  }

  async setAttended(id, attended) {
    await this.client.updateRow(this.retableId, id, [
      { column_id: this.columnIds.attended, update_cell_value: Boolean(attended) },
    ]);
    this._invalidate();
    return true;
  }

  async remove(id) {
    const deleted = await this.client.deleteRows(this.retableId, [id]);
    this._invalidate();
    return deleted > 0;
  }
}

class MemoryStore {
  constructor(seed = []) {
    this.mode = 'demo';
    this.rows = [];
    this.nextId = 1;
    for (const item of seed) this._insert(item);
  }

  _insert(item) {
    const row = { note: '', attended: false, createdAt: new Date().toISOString(), ...item, id: this.nextId++ };
    this.rows.push(row);
    return row;
  }

  async init() {}

  async list() {
    return this.rows.map((r) => ({ ...r }));
  }

  async findByEmail(email) {
    const wanted = email.toLowerCase();
    return this.rows.filter((r) => r.email.toLowerCase() === wanted).map((r) => ({ ...r }));
  }

  async add(registration) {
    return { ...this._insert(registration) };
  }

  async setAttended(id, attended) {
    const row = this.rows.find((r) => r.id === Number(id));
    if (!row) return false;
    row.attended = Boolean(attended);
    return true;
  }

  async remove(id) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== Number(id));
    return this.rows.length < before;
  }
}

// Sample (made-up) registrations so the demo does not start empty.
const DEMO_SEED = [
  { name: 'Elif Yildiz', email: 'elif.yildiz@example.edu', department: 'Computer Engineering', event: 'nocode-workshop', attended: true },
  { name: 'Mert Aksoy', email: 'mert.aksoy@example.edu', department: 'Industrial Engineering', event: 'nocode-workshop' },
  { name: 'Zeynep Kara', email: 'zeynep.kara@example.edu', department: 'Management Information Systems', event: 'api-101' },
];

module.exports = { RetableStore, MemoryStore, FIELDS, DEMO_SEED };
