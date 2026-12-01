// Apply exactly ONE D1 migration to production, atomically, without ever
// running `wrangler d1 migrations apply` (which would apply every pending
// migration). Proven method (0052, 2026-12-01): send the migration file's
// exact SQL plus wrangler's registration line in ONE batch through the D1
// API; the batch is atomic, so the schema change and its d1_migrations
// record can never diverge. See docs/d1-migrations.md.
//
// Usage:
//   node scripts/apply-single-migration.mjs precheck --migration 0052 --confirm 0052 [--snapshot FILE]
//   node scripts/apply-single-migration.mjs apply   --migration 0052 --confirm 0052 --snapshot FILE
//   node scripts/apply-single-migration.mjs verify  --migration 0052 --confirm 0052 --snapshot FILE [--verify-sql "SELECT ..."]
//
// Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID.
// The script does nothing without an explicit --migration and a matching
// --confirm. It never deploys code, never triggers an import, and never
// touches any migration other than the one named.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(repoRoot, 'worker', 'migrations');
const MIGRATION_RE = /^\d{4}$/;
const FILE_RE = (n) => new RegExp(`^${n}_[a-z0-9_]+\\.sql$`);

const USAGE = `Usage:
  node scripts/apply-single-migration.mjs precheck --migration NNNN --confirm NNNN [--snapshot FILE]
  node scripts/apply-single-migration.mjs apply   --migration NNNN --confirm NNNN --snapshot FILE
  node scripts/apply-single-migration.mjs verify  --migration NNNN --confirm NNNN --snapshot FILE [--verify-sql "SELECT ..."]

Env (required): CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID.`;

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const command = argv[2];
  if (!['precheck', 'apply', 'verify'].includes(command)) {
    console.error(USAGE);
    process.exit(2);
  }
  const allowed = new Set(command === 'verify'
    ? ['migration', 'confirm', 'snapshot', 'verify-sql']
    : ['migration', 'confirm', 'snapshot']);
  const flags = {};
  for (let i = 3; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith('--') || value === undefined || !allowed.has(key.slice(2)) || Object.hasOwn(flags, key.slice(2))) {
      console.error(USAGE);
      process.exit(2);
    }
    const camelKey = key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    flags[camelKey] = value;
  }
  return { command, ...flags };
}

function validateInput({ migration, confirm }) {
  if (!migration || !MIGRATION_RE.test(migration)) {
    fail('--migration must be exactly four digits, e.g. 0052');
  }
  if (confirm !== migration) {
    fail('--confirm must repeat the migration number exactly (confirmation mismatch)');
  }
  if (migration === '0051') {
    fail('migration 0051 (FTS5) is explicitly blocked until the 30-question production-quality test is completed');
  }
}

function requireEnv() {
  const missing = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'D1_DATABASE_ID']
    .filter((name) => !process.env[name]);
  if (missing.length) {
    fail(`missing required environment variables: ${missing.join(', ')}`);
  }
  return {
    token: process.env.CLOUDFLARE_API_TOKEN,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    databaseId: process.env.D1_DATABASE_ID,
  };
}

function findMigrationFile(migration) {
  const matches = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql') && FILE_RE(migration).test(f))
    .sort();
  if (matches.length === 0) fail(`no migration file matches ${migration}_*.sql in worker/migrations`);
  if (matches.length > 1) fail(`more than one migration file matches ${migration}: ${matches.join(', ')}`);
  return matches[0];
}

function md5(text) {
  return createHash('md5').update(text, 'utf8').digest('hex');
}

function summary(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`, 'utf8');
  }
}

async function d1Query(env, sql) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.accountId}/d1/database/${env.databaseId}/query`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql }),
    });
  } catch (error) {
    fail(`D1 API request failed: ${error.message}`);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    fail(`D1 API returned an unreadable response (HTTP ${res.status})`);
  }
  if (!res.ok || !data.success) {
    const messages = (data.errors || []).map((e) => e.message).join('; ');
    fail(`D1 API error (HTTP ${res.status}): ${messages || 'unknown error'}`);
  }
  return data.result;
}

async function readMigrations(env) {
  const result = await d1Query(env, 'SELECT id, name FROM d1_migrations ORDER BY id');
  return result[0]?.results ?? [];
}

function listMigrationFiles() {
  return readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
}

function readSnapshot(path) {
  if (!path || !existsSync(path)) {
    fail(`snapshot file not found: ${path || '(none)'} — run precheck first`);
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    fail(`snapshot file is not valid JSON: ${path}`);
  }
}

// Exactly the registration line wrangler appends when it applies a migration.
function registrationLine(filename) {
  return `INSERT INTO "d1_migrations" (name) values ('${filename}');`;
}

async function precheck({ migration, snapshot }) {
  const env = requireEnv();
  const filename = findMigrationFile(migration);
  const content = readFileSync(join(migrationsDir, filename), 'utf8');
  if (!content.trim()) fail(`migration file is empty: ${filename}`);
  const hash = md5(content);
  const applied = await readMigrations(env);
  const appliedNames = new Set(applied.map((r) => r.name));
  const already = applied.find((r) => r.name === filename);
  if (already) {
    fail(`${filename} is already applied (d1_migrations id ${already.id}) — refusing to apply it again`);
  }
  const pending = listMigrationFiles().filter((f) => !appliedNames.has(f));
  const snapshotData = {
    migration,
    filename,
    md5: hash,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    appliedBefore: applied,
    pending,
    checkedAt: new Date().toISOString(),
  };
  const snapshotPath = snapshot || 'd1-migrations-before.json';
  writeFileSync(snapshotPath, `${JSON.stringify(snapshotData, null, 2)}\n`, 'utf8');
  summary(
    `## Precheck: ${migration} (${filename})\n`
    + `- File md5: \`${hash}\` (${snapshotData.sizeBytes} bytes)\n`
    + `- Applied migrations in production D1: ${applied.length} (last: ${applied.at(-1)?.name ?? 'none'})\n`
    + `- Pending migrations (not yet applied): ${pending.length ? pending.join(', ') : 'none'}\n`
    + `- This run will apply ONLY ${filename}; nothing else will be touched.`,
  );
}

async function apply({ migration, snapshot }) {
  const env = requireEnv();
  const snap = readSnapshot(snapshot);
  if (snap.migration !== migration) {
    fail(`snapshot is for migration ${snap.migration}, not ${migration} — run precheck for ${migration} first`);
  }
  const filename = findMigrationFile(migration);
  if (filename !== snap.filename) {
    fail(`migration file changed after precheck: expected ${snap.filename}, found ${filename}`);
  }
  const content = readFileSync(join(migrationsDir, filename), 'utf8');
  if (md5(content) !== snap.md5) {
    fail(`migration file ${filename} changed after precheck (md5 mismatch) — refusing to apply`);
  }
  const appliedNow = await readMigrations(env);
  if (appliedNow.some((r) => r.name === filename)) {
    fail(`${filename} is already applied — refusing to apply it again`);
  }
  const canonicalRows = (rows) => JSON.stringify(rows.map(({ id, name }) => ({ id, name })));
  if (canonicalRows(snap.appliedBefore) !== canonicalRows(appliedNow)) {
    fail('d1_migrations rows (id and name) changed between precheck and apply — refusing to apply (re-run precheck)');
  }
  // One atomic batch: the file's exact SQL plus wrangler's registration line.
  const batch = `${content}\n${registrationLine(filename)}`;
  const results = await d1Query(env, batch);
  const failed = results.filter((r) => r.success === false);
  if (failed.length) {
    fail(`D1 batch failed for ${failed.length} statement(s): ${JSON.stringify(failed).slice(0, 500)}`);
  }
  for (const [i, r] of results.entries()) {
    const meta = r.meta || {};
    console.log(`statement ${i + 1}: ok (changes=${meta.changes ?? '?'}, rows_read=${meta.rows_read ?? '?'}, duration_ms=${meta.duration ?? '?'})`);
  }
  summary(`## Apply: ${migration} (${filename})\n- Batch applied: ${results.length} statement(s), all successful (schema change + d1_migrations record in one atomic batch).`);
}

async function verify({ migration, snapshot, verifySql }) {
  const env = requireEnv();
  const snap = readSnapshot(snapshot);
  if (snap.migration !== migration) {
    fail(`snapshot is for migration ${snap.migration}, not ${migration} — run precheck for ${migration} first`);
  }
  const appliedAfter = await readMigrations(env);
  const beforeById = new Map(snap.appliedBefore.map((row) => [row.id, row.name]));
  const afterById = new Map(appliedAfter.map((row) => [row.id, row.name]));
  const changed = [...beforeById].filter(([id, name]) => afterById.get(id) !== name);
  const added = appliedAfter.filter((row) => !beforeById.has(row.id));
  if (changed.length) {
    fail(`existing d1_migrations rows changed or disappeared: ${changed.map(([id, name]) => `${id}:${name}`).join(', ')}`);
  }
  if (added.length !== 1 || added[0].name !== snap.filename || appliedAfter.length !== snap.appliedBefore.length + 1) {
    fail(`expected exactly one new d1_migrations row for ${snap.filename}; got: ${added.map((r) => `${r.id}:${r.name}`).join(', ') || 'none'}`);
  }
  let verifyNote = '- No extra verification SQL was given.';
  if (verifySql) {
    const sql = verifySql.trim();
    if (!/^SELECT\b/i.test(sql) || /;|--|\/\*/.test(sql)
        || /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|PRAGMA|ATTACH|DETACH|VACUUM|BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) {
      fail('--verify-sql accepts one plain SELECT statement only; WITH/CTE, comments, semicolons and mutating keywords are rejected');
    }
    const result = await d1Query(env, sql);
    const rows = result[0]?.results ?? [];
    verifyNote = `- Verification SQL returned ${rows.length} row(s): ${JSON.stringify(rows.slice(0, 20))}`;
  }
  writeFileSync('d1-migrations-after.json', `${JSON.stringify({ migration, filename: snap.filename, appliedAfter, added }, null, 2)}\n`, 'utf8');
  summary(
    `## Verify: ${migration} (${snap.filename})\n`
    + `- Newly applied migration: ${added[0].name} (d1_migrations id ${added[0].id})\n`
    + `- No other migration was applied; no migration was removed.\n`
    + verifyNote,
  );
}

async function main() {
  const { command, ...flags } = parseArgs(process.argv);
  validateInput(flags);
  if (command === 'precheck') await precheck(flags);
  else if (command === 'apply') await apply(flags);
  else await verify(flags);
  console.log('OK');
}

main().catch((error) => fail(error.message));
