import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildMembershipApprovalEmail } from '../worker/src/admin-membership.js';

test('membership management is routed and guarded by membership roles', async () => {
  const source = await readFile(new URL('../worker/src/admin-membership.js', import.meta.url), 'utf8');
  assert.match(source, /membership_manager/);
  assert.match(source, /membership_status/);
  assert.match(source, /decision === 'rejected'/);
  assert.match(source, /hashPassword/);
});

test('new registrations wait for admin approval while existing members are preserved', async () => {
  const migration = await readFile(new URL('../worker/migrations/0024_membership_approval.sql', import.meta.url), 'utf8');
  const auth = await readFile(new URL('../worker/src/auth/routes.js', import.meta.url), 'utf8');
  assert.match(migration, /DEFAULT 'pending'/);
  assert.match(migration, /UPDATE users SET membership_status='approved'/);
  assert.match(auth, /membershipApproved/);
  assert.match(auth, /membership_status/);
});

test('membership approval email has a personalized welcome and login link', async () => {
  const source = await readFile(new URL('../worker/src/admin-membership.js', import.meta.url), 'utf8');
  assert.match(source, /buildMembershipApprovalEmail/);
  assert.match(source, /تبریک و خوش‌آمدگویی/);
  assert.match(source, /approval-email/);
  assert.match(source, /emailSent/);
});

test('approval email personalizes salutation and includes member details and login link', () => {
  const text = buildMembershipApprovalEmail({
    displayName: 'سارا احمدی',
    gender: 'female',
    position: 'lawyer',
    membershipNo: 'MLA-2042',
    loginUrl: 'https://mokhtari.ir/#/login',
  });
  assert.match(text, /سرکار خانم سارا احمدی/);
  assert.match(text, /وکیل محترم دادگستری/);
  assert.match(text, /MLA-2042/);
  assert.match(text, /https:\/\/mokhtari\.ir\/#\/login/);
  assert.match(text, /مورد تأیید مدیر آکادمی قرار گرفته است/);
});


test('member login recovery endpoints are role-guarded and never expose password or token material', async () => {
  const source = await readFile(new URL('../worker/src/admin-membership.js', import.meta.url), 'utf8');
  assert.match(source, /login-diagnostics/);
  assert.match(source, /login-recovery/);
  assert.match(source, /failed_logins=0,locked_until=NULL/);
  assert.match(source, /requestPasswordReset/);
  assert.match(source, /resendVerification/);
  assert.match(source, /DELETE FROM sessions WHERE user_id/);
  assert.match(source, /member_auth_admin_events/);
  assert.doesNotMatch(source, /password_hash\s*,\s*token_hash/);
});

test('member login recovery audit events are persisted without storing credentials or tokens', async () => {
  const migration = await readFile(new URL('../worker/migrations/0053_member_auth_admin_events.sql', import.meta.url), 'utf8');
  assert.match(migration, /actor_id/);
  assert.match(migration, /target_user_id/);
  assert.match(migration, /action/);
  assert.doesNotMatch(migration, /^\\s*(?:password_hash|token_hash)\\s+/im);
});

test('audit logging failure does not turn a completed member recovery action into a failed operation', async () => {
  const source = await readFile(new URL('../worker/src/admin-membership.js', import.meta.url), 'utf8');
  assert.match(source, /let auditRecorded = true/);
  assert.match(source, /auditRecorded = false/);
  assert.match(source, /return json\(\{ok:true,action,auditRecorded\}\)/);
});
