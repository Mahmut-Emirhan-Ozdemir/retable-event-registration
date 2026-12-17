'use strict';
// A fake Retable API, written from the public API documentation.
// It lets the tests run without a real account or internet access.

const http = require('http');

const ALLOWED_TYPES = ['text', 'number', 'checkbox', 'image', 'calendar', 'color', 'email', 'phonenumber', 'percent'];

function createFakeRetable({ apiKey = 'RTBL-v1-test' } = {}) {
  const db = { workspaces: [], projects: [], retables: [] };
  const calls = [];
  let seq = 1;
  const id = (prefix) => `${prefix}${seq++}`;
  const now = () => new Date().toISOString();

  const newRetable = (projectId, workspaceId) => {
    const retable = {
      id: id('rt'), title: 'Retable 1', description: null, project_id: projectId, workspace_id: workspaceId,
      columns: [{ column_id: id('col'), title: 'A', type: 'text', created_at: now() }],
      rows: [], nextRowId: 1, created_at: now(),
    };
    db.retables.push(retable);
    return retable;
  };
  const publicRetable = ({ rows, nextRowId, ...rest }) => rest;
  const publicRow = (retable, row) => ({
    row_id: row.row_id, created_at: row.created_at, updated_at: row.updated_at,
    columns: retable.columns.map((c) => ({ column_id: c.column_id, title: c.title, cell_value: row.cells[c.column_id] ?? null })),
  });

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const send = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      const url = new URL(req.url, 'http://fake');
      const path = url.pathname.replace(/^\/v1\/public/, '');
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      calls.push({ method: req.method, path, body });

      if (req.headers.apikey !== apiKey) return send(401, { message: 'Unauthorized' });

      let m;
      if (req.method === 'GET' && path === '/workspace') {
        return send(200, { data: { workspaces: db.workspaces, count: db.workspaces.length } });
      }
      if (req.method === 'POST' && path === '/workspace') {
        const ws = { id: id('ws'), name: body.name || 'Workspace', description: body.description ?? null, created_at: now() };
        db.workspaces.push(ws);
        return send(201, { data: ws });
      }
      if ((m = path.match(/^\/workspace\/(\w+)\/project$/))) {
        if (req.method === 'GET') {
          const projects = db.projects.filter((p) => p.workspace_id === m[1]);
          return send(200, { data: { projects, count: projects.length } });
        }
        if (req.method === 'POST') {
          if (!body.name) return send(400, { message: 'name required' });
          const project = { id: id('prj'), name: body.name, description: body.description ?? null, workspace_id: m[1], is_deleted: false };
          db.projects.push(project);
          const retable = newRetable(project.id, m[1]);
          return send(201, { data: { ...project, retables: [publicRetable(retable)] } });
        }
      }
      if ((m = path.match(/^\/project\/(\w+)\/retable$/))) {
        if (req.method === 'GET') {
          const retables = db.retables.filter((r) => r.project_id === m[1]).map(publicRetable);
          return send(200, { data: { retables, count: retables.length } });
        }
        if (req.method === 'POST') {
          const project = db.projects.find((p) => p.id === m[1]);
          if (!project) return send(404, { message: 'Not found' });
          return send(201, { data: publicRetable(newRetable(project.id, project.workspace_id)) });
        }
      }

      if ((m = path.match(/^\/retable\/(\w+)(\/column|\/data|\/search)?$/))) {
        const retable = db.retables.find((r) => r.id === m[1]);
        if (!retable) return send(404, { message: 'Not found' });
        const sub = m[2] || '';

        if (sub === '' && req.method === 'GET') return send(200, { data: publicRetable(retable) });

        if (sub === '/column' && req.method === 'POST') {
          if (!Array.isArray(body.columns) || body.columns.some((c) => !c.title || !ALLOWED_TYPES.includes(c.type))) {
            return send(400, { message: 'Bad Request' });
          }
          for (const c of body.columns) retable.columns.push({ column_id: id('col'), title: c.title, type: c.type, created_at: now() });
          return send(201, { data: { columns: retable.columns } });
        }

        if (sub === '/data' && req.method === 'GET') {
          return send(200, { data: { rows: retable.rows.map((r) => publicRow(retable, r)) } });
        }
        if (sub === '/data' && req.method === 'POST') {
          const inserted = [];
          for (const item of body.data || []) {
            const cells = {};
            for (const c of item.columns || []) {
              if (!('cell_value' in c)) return send(400, { message: 'cell_value required' });
              cells[c.column_id] = c.cell_value;
            }
            const row = { row_id: retable.nextRowId++, created_at: now(), updated_at: null, cells };
            retable.rows.push(row);
            inserted.push(publicRow(retable, row));
          }
          if (!inserted.length) return send(400, { message: 'Bad Request' });
          return send(201, { data: { rows: inserted } });
        }
        if (sub === '/data' && req.method === 'PUT') {
          const updated = [];
          for (const item of body.rows || []) {
            const row = retable.rows.find((r) => r.row_id === item.row_id);
            if (!row) continue;
            for (const c of item.columns || []) row.cells[c.column_id] = c.update_cell_value;
            row.updated_at = now();
            updated.push(row.row_id);
          }
          return send(200, { data: updated });
        }
        if (sub === '/data' && req.method === 'DELETE') {
          const before = retable.rows.length;
          retable.rows = retable.rows.filter((r) => !(body.row_ids || []).includes(r.row_id));
          return send(200, { data: { deleted_row_count: before - retable.rows.length } });
        }
        if (sub === '/search' && req.method === 'GET') {
          const columnId = url.searchParams.get('columnID');
          const term = (url.searchParams.get('term') || '').toLowerCase();
          if (!columnId || !term) return send(400, { message: 'Bad Request' });
          const rows = retable.rows.filter((r) => String(r.cells[columnId] ?? '').toLowerCase().includes(term));
          return send(200, { data: { rows: rows.map((r) => publicRow(retable, r)) } });
        }
      }
      return send(404, { message: 'Not found' });
    });
  });

  return {
    db,
    calls,
    apiKey,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return `http://127.0.0.1:${server.address().port}/v1/public`;
    },
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

module.exports = { createFakeRetable };
