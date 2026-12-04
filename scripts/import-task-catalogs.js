const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const catalogsDir = path.join(rootDir, 'data', 'task-catalogs');
const migrationPath = path.join(
  rootDir,
  'supabase',
  'migrations',
  '20261205020400_import_600_microtasks.sql'
);

function sqlString(value) {
  return `'${String(value).replaceAll('\'', '\'\'')}'`;
}

function validateCatalog(fileName, catalog) {
  if (!catalog || !Array.isArray(catalog.tasks)) {
    throw new Error(`${fileName}: expected an object with a tasks array`);
  }
  if (catalog.totalTasks !== catalog.tasks.length) {
    throw new Error(`${fileName}: totalTasks (${catalog.totalTasks}) does not match tasks (${catalog.tasks.length})`);
  }

  catalog.tasks.forEach((task, index) => {
    const required = ['code', 'title', 'domain', 'payoutKES', 'estMinutes', 'prompt', 'writingGuidance', 'options', 'rules'];
    for (const field of required) {
      if (task[field] === undefined || task[field] === null || task[field] === '') {
        throw new Error(`${fileName}: task ${index + 1} is missing ${field}`);
      }
    }
    if (!Number.isFinite(Number(task.payoutKES)) || Number(task.payoutKES) <= 0 || Number(task.payoutKES) > 500) {
      throw new Error(`${fileName}: task ${task.code} has an invalid payoutKES`);
    }
    if (!Number.isInteger(Number(task.estMinutes)) || Number(task.estMinutes) <= 0) {
      throw new Error(`${fileName}: task ${task.code} has an invalid estMinutes`);
    }
    if (!Array.isArray(task.options) || !Array.isArray(task.rules)) {
      throw new Error(`${fileName}: task ${task.code} options and rules must be arrays`);
    }
  });
}

const catalogFiles = fs.readdirSync(catalogsDir)
  .filter((fileName) => fileName.endsWith('.json'))
  .sort();

if (!catalogFiles.length) {
  throw new Error(`No task catalog JSON files found in ${catalogsDir}`);
}

const tasks = [];
const seenCodes = new Set();

for (const fileName of catalogFiles) {
  const catalog = JSON.parse(fs.readFileSync(path.join(catalogsDir, fileName), 'utf8'));
  validateCatalog(fileName, catalog);
  for (const task of catalog.tasks) {
    if (seenCodes.has(task.code)) {
      throw new Error(`Duplicate task code: ${task.code}`);
    }
    seenCodes.add(task.code);
    tasks.push(task);
  }
}

const values = tasks.map((task, index) => '(' + [
  sqlString(task.code),
  sqlString(task.title),
  sqlString(task.domain),
  Number(task.payoutKES).toFixed(2),
  Number(task.estMinutes),
  sqlString(task.prompt),
  sqlString(task.writingGuidance),
  sqlString(JSON.stringify(task.options)) + '::jsonb',
  sqlString(JSON.stringify(task.rules)) + '::jsonb',
  'true',
  `statement_timestamp() - ${tasks.length - index} * interval '1 microsecond'`
] .join(', ') + ')').join(',\n');

const migration = `-- Imports and updates the organized KaziPulse microtask catalog JSON files.
-- Run again safely: existing task codes are updated and missing task codes are inserted.

insert into public.task_catalog (
  code,
  title,
  domain,
  payout_kes,
  est_minutes,
  prompt,
  writing_guidance,
  options,
  rules,
  is_active,
  created_at
) values
${values
  .replace(/^/gm, '  ')
  .replace(/,\n  /g, ',\n  ')}
on conflict (code) do update set
  title = excluded.title,
  domain = excluded.domain,
  payout_kes = excluded.payout_kes,
  est_minutes = excluded.est_minutes,
  prompt = excluded.prompt,
  writing_guidance = excluded.writing_guidance,
  options = excluded.options,
  rules = excluded.rules,
  is_active = excluded.is_active;
`;

fs.writeFileSync(migrationPath, migration);
console.log(`Imported ${tasks.length} tasks from ${catalogFiles.length} catalogs into ${path.relative(rootDir, migrationPath)}`);
