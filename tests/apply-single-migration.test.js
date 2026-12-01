import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const workflow = readFileSync(new URL('../.github/workflows/apply-single-migration.yml', import.meta.url), 'utf8');
const helper = readFileSync(new URL('../scripts/apply-single-migration.mjs', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/d1-migrations.md', import.meta.url), 'utf8');
const scriptPath = fileURLToPath(new URL('../scripts/apply-single-migration.mjs', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function runHelper(args) {
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_ACCOUNT_ID;
  delete env.D1_DATABASE_ID;
  return spawnSync('node', [scriptPath, ...args], { cwd: repoRoot, env, encoding: 'utf8' });
}

test('single-migration workflow is manual-only', () => {
  assert.ok(workflow.includes('workflow_dispatch:'), 'workflow must be manually dispatched');
  assert.ok(!workflow.includes('\n  push:'), 'single-migration workflow must not run on pushes');
  assert.ok(!workflow.includes('pull_request:'), 'single-migration workflow must not run on pull requests');
  assert.ok(!workflow.includes('schedule:'), 'single-migration workflow must not run on a schedule');
  assert.ok(!workflow.includes('cron:'), 'single-migration workflow must not have a cron trigger');
  assert.ok(workflow.includes('migration:'), 'migration input must exist');
  assert.ok(workflow.includes('confirm:'), 'confirm input must exist');
  assert.ok(workflow.includes('verify_sql:'), 'optional verify_sql input must exist');
  assert.ok(workflow.includes('WORKFLOW_REF') && workflow.includes('refs/heads/main'), 'workflow must run only from main');
  assert.ok(!workflow.includes('${{ inputs.migration }}"'), 'workflow inputs must not be interpolated into shell source');
  assert.ok(!workflow.includes('${{ env.CLOUDFLARE_API_TOKEN }}'), 'GITHUB_ENV values must not be read through expression context');
  assert.ok(workflow.includes('wrangler@4'), 'Wrangler must be constrained to the supported major version');
});

test('single-migration workflow never applies all pending migrations and never deploys', () => {
  assert.ok(!workflow.includes('run: wrangler d1 migrations apply'), 'workflow must never run wrangler d1 migrations apply');
  assert.ok(!workflow.includes('migrations apply wefagh-db'), 'workflow must never run wrangler d1 migrations apply');
  assert.ok(!workflow.includes('wrangler deploy'), 'workflow must never deploy code');
  assert.ok(!workflow.includes('import_ekhtebar_corpus'), 'workflow must never trigger an import');
  assert.ok(!workflow.includes('import_iran_graphrag'), 'workflow must never trigger an import');
  assert.ok(workflow.includes('wrangler d1 export'), 'workflow must back up D1 before applying');
  assert.ok(workflow.includes('upload-artifact'), 'workflow must upload the backup as an artifact');
  assert.ok(workflow.includes('group: cloudflare-legal-corpus-import'), 'workflow must serialize against deploy/import runs');
  assert.ok(workflow.includes('cancel-in-progress: false'), 'a migration run must never be cancelled mid-flight');
});

test('single-migration workflow runs precheck, backup, apply and verify in order', () => {
  const precheck = workflow.indexOf('apply-single-migration.mjs precheck');
  const backup = workflow.indexOf('wrangler d1 export');
  const apply = workflow.indexOf('apply-single-migration.mjs apply');
  const verify = workflow.indexOf('apply-single-migration.mjs verify');
  assert.ok(precheck > 0 && backup > 0 && apply > 0 && verify > 0, 'all four steps must exist');
  assert.ok(precheck < backup && backup < apply && apply < verify, 'steps must run in order: precheck, backup, apply, verify');
  assert.ok(workflow.includes('d1-migrations-before.json'), 'precheck snapshot must be passed to apply/verify');
  assert.ok(workflow.includes('d1-migrations-after.json'), 'verify snapshot must be uploaded');
});

test('helper script uses the proven atomic batch method', () => {
  assert.ok(helper.includes('INSERT INTO "d1_migrations" (name) values ('), 'helper must append wrangler registration line');
  assert.ok(helper.includes('/d1/database/'), 'helper must call the D1 API');
  assert.ok(helper.includes('/query'), 'helper must use the D1 query endpoint');
  assert.ok(helper.includes('SELECT id, name FROM d1_migrations'), 'helper must read d1_migrations for precheck/verify');
  assert.ok(helper.includes('confirm !== migration'), 'helper must require confirm to repeat the migration number');
  assert.ok(helper.includes('CLOUDFLARE_API_TOKEN'), 'helper must read credentials from the environment');
  assert.ok(!helper.includes('migrations apply wefagh-db'), 'helper must never invoke wrangler d1 migrations apply');
  assert.ok(!helper.includes('child_process'), 'helper must never spawn a subprocess');
  assert.ok(!helper.includes('spawn'), 'helper must never spawn a subprocess');
  assert.ok(helper.includes('changed after precheck'), 'helper must refuse when the file changes after precheck');
  assert.ok(helper.includes('exactly one new d1_migrations row'), 'verify must require exactly one new migration row');
  assert.ok(helper.includes('canonicalRows'), 'apply must compare the exact precheck id/name snapshot');
  assert.ok(helper.includes("migration === '0051'"), 'FTS5 migration 0051 must be blocked');
  assert.ok(helper.includes('plain SELECT statement only'), 'verify SQL must be SELECT-only');
});

test('helper refuses to run without explicit input (offline validation)', () => {
  const noArgs = runHelper([]);
  assert.notEqual(noArgs.status, 0, 'no arguments must fail');
  assert.match(noArgs.stderr + noArgs.stdout, /Usage:/, 'no arguments must print usage');

  const badFormat = runHelper(['precheck', '--migration', '52', '--confirm', '52']);
  assert.notEqual(badFormat.status, 0, 'a two-digit migration number must fail');
  assert.match(badFormat.stderr, /four digits/, 'bad migration format must be reported');

  const mismatch = runHelper(['precheck', '--migration', '0052', '--confirm', '0053']);
  assert.notEqual(mismatch.status, 0, 'confirm mismatch must fail');
  assert.match(mismatch.stderr, /confirm/, 'confirm mismatch must be reported');

  const noEnv = runHelper(['precheck', '--migration', '0052', '--confirm', '0052']);
  assert.notEqual(noEnv.status, 0, 'missing credentials must fail before any network call');
  assert.match(noEnv.stderr, /CLOUDFLARE_API_TOKEN/, 'missing credentials must be reported');
});

test('docs record the out-of-order 0052 registration', () => {
  assert.ok(docs.includes('0052'), 'docs must mention migration 0052');
  assert.ok(docs.includes('49'), 'docs must record d1_migrations id 49 for 0052');
  assert.ok(docs.includes('0049') && docs.includes('0050') && docs.includes('0051'), 'docs must list the still-pending migrations');
  assert.ok(docs.includes('756ea8ad24ec0a12e0a23b889f7d6128'), 'docs must record the 0052 file md5');
  assert.ok(docs.includes('apply-single-migration.yml'), 'docs must point to the single-migration workflow');
  assert.ok(docs.includes('هرگز فرض نکنید'), 'docs must state the rule against assuming id order equals file order');
  assert.ok(docs.includes('FTS5'), 'docs must note that 0051 (FTS5) stays on hold');
});

test('helper rejects unknown and duplicate flags', () => {
  const unknown = runHelper(['precheck', '--migration', '0052', '--confirm', '0052', '--surprise', 'x']);
  assert.notEqual(unknown.status, 0);
  const duplicate = runHelper(['precheck', '--migration', '0052', '--migration', '0052', '--confirm', '0052']);
  assert.notEqual(duplicate.status, 0);
});

test('helper blocks the held FTS5 migration before network access', () => {
  const blocked = runHelper(['precheck', '--migration', '0051', '--confirm', '0051']);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /FTS5/);
});

test('helper accepts only plain read-only SELECT verification SQL', () => {
  assert.ok(helper.includes("if (!/^SELECT\\b/i.test(sql)"));
  assert.ok(helper.includes('mutating keywords are rejected'));
  assert.ok(!helper.includes('WITH ... SELECT'));
});
