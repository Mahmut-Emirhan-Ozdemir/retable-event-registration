'use strict';
// Setup script: creates the project and table in Retable through the API,
// adds the required columns and writes the table id to the .env file.
//
// Usage:  npm run setup

const { loadEnv, saveEnvValue } = require('../lib/env');
const { RetableClient } = require('../lib/retable');
const { FIELDS } = require('../lib/store');

const PROJECT_NAME = 'Event Registration';

// The API is in beta, so the shape of "create" responses may vary;
// look for the id in a few likely places.
const pickId = (obj, key) => obj?.id ?? obj?.[key]?.id ?? null;

async function runSetup({ client, retableId, log = console.log }) {
  let workspaceId = null;
  let projectId = null;

  if (!retableId) {
    // 1) Workspace: use the first one, or create one if none exists.
    const workspaces = await client.listWorkspaces();
    let workspace = workspaces[0];
    if (!workspace) {
      const created = await client.createWorkspace({ name: 'Events' });
      workspace = { id: pickId(created, 'workspace') };
      log('Workspace created.');
    }
    workspaceId = workspace.id;

    // 2) Project: reuse one with the same name so the script is safe to re-run.
    let project = (await client.listProjects(workspaceId)).find((p) => p.name === PROJECT_NAME && !p.is_deleted);
    if (!project) {
      const created = await client.createProject(workspaceId, {
        name: PROJECT_NAME,
        description: 'Data for the event registration app',
        color: '#0f766e',
      });
      const id = pickId(created, 'project');
      project = id ? { id } : (await client.listProjects(workspaceId)).find((p) => p.name === PROJECT_NAME);
      log(`Project created: ${PROJECT_NAME}`);
    } else {
      log(`Using existing project: ${PROJECT_NAME}`);
    }
    if (!project?.id) throw new Error('Could not determine the project id.');
    projectId = project.id;

    // 3) Table: a new project comes with a default table; create one if it does not.
    let retable = (await client.listRetables(projectId))[0];
    if (!retable) {
      const created = await client.createRetable(projectId);
      retable = { id: pickId(created, 'retable') };
      log('Table created.');
    }
    if (!retable?.id) throw new Error('Could not determine the table id.');
    retableId = retable.id;
  }

  // 4) Add any missing columns.
  const retable = await client.getRetable(retableId);
  const existing = new Set((retable?.columns ?? []).map((c) => c.title));
  const missing = Object.values(FIELDS).filter((f) => !existing.has(f.title));
  if (missing.length) {
    await client.addColumns(retableId, missing.map(({ title, type }) => ({ title, type })));
    log(`Columns added: ${missing.map((f) => f.title).join(', ')}`);
  } else {
    log('All columns already exist.');
  }

  return { workspaceId, projectId, retableId };
}

async function main() {
  loadEnv();
  const apiKey = process.env.RETABLE_API_KEY;
  if (!apiKey) {
    console.error('Create a .env file in the project folder and set RETABLE_API_KEY first. (See README.md)');
    process.exit(1);
  }

  const client = new RetableClient({ apiKey, baseUrl: process.env.RETABLE_BASE_URL || undefined });
  const result = await runSetup({ client, retableId: process.env.RETABLE_ID || null });

  saveEnvValue('RETABLE_ID', result.retableId);
  console.log('\nSetup complete. RETABLE_ID was written to .env.');
  if (result.workspaceId) {
    console.log(`Open the table: https://app.retable.io/retable/${result.workspaceId}/${result.projectId}/${result.retableId}`);
  }
  console.log('You can now start the app with "npm start".');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Setup failed:', err.message);
    if (err.body) console.error('API response:', JSON.stringify(err.body));
    process.exit(1);
  });
}

module.exports = { runSetup };
