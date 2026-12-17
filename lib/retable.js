'use strict';
// A small client for the Retable Public API (v1, beta).
// Docs: https://docs.retable.io/retable-user-guide/retable-api/api
//
// - Authentication: the "ApiKey" header
// - Responses are wrapped in { data: ... }
// - Rate limit: 12 requests per second. Requests are queued and spaced out.

const DEFAULT_BASE_URL = 'https://api.retable.io/v1/public';

const STATUS_MESSAGES = {
  400: 'Bad request (400). Check the fields that were sent.',
  401: 'The API key is missing or invalid (401).',
  402: 'The row limit of your plan has been reached (402).',
  403: 'You are not allowed to do this (403). You must be an owner or editor of the table.',
  404: 'Not found (404). Check the IDs.',
  423: 'The API key is disabled (423). Enable it from your Retable profile.',
  429: 'Too many requests (429). Wait a moment and try again.',
};

class RetableError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'RetableError';
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class RetableClient {
  /**
   * @param {object} options
   * @param {string} options.apiKey      Retable API key
   * @param {string} [options.baseUrl]   Lets tests point the client at a fake server
   * @param {number} [options.minIntervalMs] Minimum delay between two requests
   */
  constructor({ apiKey, baseUrl = DEFAULT_BASE_URL, minIntervalMs = 100, fetchImpl = fetch } = {}) {
    if (!apiKey) throw new Error('A Retable API key is required.');
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.minIntervalMs = minIntervalMs;
    this.fetch = fetchImpl;
    this._chain = Promise.resolve();
    this._last = 0;
  }

  // Runs requests one at a time so we stay under the rate limit.
  _schedule(task) {
    const run = async () => {
      const wait = this.minIntervalMs - (Date.now() - this._last);
      if (wait > 0) await sleep(wait);
      this._last = Date.now();
      return task();
    };
    const result = this._chain.then(run, run);
    this._chain = result.catch(() => {});
    return result;
  }

  async request(method, path, { query, body } = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(query || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    return this._schedule(async () => {
      let response;
      try {
        response = await this.fetch(url, {
          method,
          headers: {
            ApiKey: this.apiKey,
            Accept: 'application/json',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (cause) {
        throw new RetableError(0, 'Could not reach the Retable API. Check your internet connection.', String(cause));
      }

      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        // Non-JSON response: reported below as raw text
      }

      if (!response.ok) {
        const message = STATUS_MESSAGES[response.status] || `Retable API error (${response.status}).`;
        throw new RetableError(response.status, message, json ?? text);
      }
      // Responses come wrapped in { data: ... }; otherwise return the body itself.
      return json && json.data !== undefined ? json.data : json;
    });
  }

  // --- Workspaces ----------------------------------------------------------
  async listWorkspaces() {
    const data = await this.request('GET', '/workspace');
    return data?.workspaces ?? [];
  }

  createWorkspace({ name, description } = {}) {
    return this.request('POST', '/workspace', { body: { name, description } });
  }

  // --- Projects ------------------------------------------------------------
  async listProjects(workspaceId) {
    const data = await this.request('GET', `/workspace/${workspaceId}/project`);
    return data?.projects ?? [];
  }

  getProject(projectId) {
    return this.request('GET', `/project/${projectId}`);
  }

  createProject(workspaceId, { name, description, color } = {}) {
    return this.request('POST', `/workspace/${workspaceId}/project`, { body: { name, description, color } });
  }

  // --- Retables (tables) ---------------------------------------------------
  async listRetables(projectId) {
    const data = await this.request('GET', `/project/${projectId}/retable`);
    return data?.retables ?? [];
  }

  getRetable(retableId) {
    return this.request('GET', `/retable/${retableId}`);
  }

  createRetable(projectId) {
    return this.request('POST', `/project/${projectId}/retable`);
  }

  // --- Columns -------------------------------------------------------------
  /** @param {{title: string, type: string}[]} columns */
  async addColumns(retableId, columns) {
    const data = await this.request('POST', `/retable/${retableId}/column`, { body: { columns } });
    return data?.columns ?? [];
  }

  // --- Rows ----------------------------------------------------------------
  async getRows(retableId) {
    const data = await this.request('GET', `/retable/${retableId}/data`);
    return data?.rows ?? [];
  }

  /** @param {{column_id: string, cell_value: any}[]} cells */
  async insertRow(retableId, cells) {
    const data = await this.request('POST', `/retable/${retableId}/data`, {
      body: { data: [{ columns: cells }] },
    });
    return data?.rows?.[0] ?? null;
  }

  /** @param {{column_id: string, update_cell_value: any}[]} cells */
  updateRow(retableId, rowId, cells) {
    return this.request('PUT', `/retable/${retableId}/data`, {
      body: { rows: [{ row_id: Number(rowId), columns: cells }] },
    });
  }

  async deleteRows(retableId, rowIds) {
    const data = await this.request('DELETE', `/retable/${retableId}/data`, {
      body: { row_ids: rowIds.map(Number) },
    });
    return data?.deleted_row_count ?? 0;
  }

  async searchRows(retableId, columnId, term) {
    const data = await this.request('GET', `/retable/${retableId}/search`, {
      query: { columnID: columnId, term },
    });
    return data?.rows ?? [];
  }
}

module.exports = { RetableClient, RetableError, DEFAULT_BASE_URL };
