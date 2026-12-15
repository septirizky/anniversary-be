import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, verifyPassword } from '../src/modules/auth/auth.service.js';
import { hasPermission, PERMISSIONS } from '../src/modules/auth/permissions.js';
import { can as frontendCan, PERMISSIONS as frontendPermissions } from '../../client/src/auth/permissions.js';
import { loginSchema } from '../src/modules/auth/auth.schemas.js';
import { createStaffSchema, updateStaffSchema } from '../src/modules/staff/staff.schemas.js';

test('passwords are bcrypt hashes and verify without exposing plaintext', async () => {
  const password = 'Unit-Test-Password-Long-92!';
  const hash = await hashPassword(password);
  assert.match(hash, /^\$2[aby]\$12\$/);
  assert.notEqual(hash, password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('incorrect', hash), false);
});

test('login and staff-management payloads are validated strictly', () => {
  assert.equal(loginSchema.safeParse({ username: ' staff ', password: 'x' }).success, true);
  assert.equal(loginSchema.safeParse({ username: '', password: 'x', extra: true }).success, false);
  assert.equal(createStaffSchema.safeParse({ username: 'new.staff', displayName: 'New Staff', password: 'a-long-password-12', role: 'GAME_OPERATOR' }).success, true);
  assert.equal(createStaffSchema.safeParse({ username: 'new staff', displayName: 'New Staff', password: 'short', role: 'GAME_OPERATOR' }).success, false);
  assert.equal(updateStaffSchema.safeParse({}).success, false);
  assert.equal(updateStaffSchema.safeParse({ role: 'SUPERUSER' }).success, false);
});

test('permissions enforce the agreed role boundaries', () => {
  assert.equal(hasPermission('ADMIN', PERMISSIONS.QUIZ_CONTENT_MANAGE), true);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.GAMES_OPERATE), true);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.DRAW_OPERATE), true);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.PARTICIPANTS_VIEW), false);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.LEADERBOARD_VIEW), false);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.QUIZ_CONTENT_MANAGE), false);
  assert.equal(hasPermission('CHECKIN_OPERATOR', PERMISSIONS.CHECKIN_PROCESS), true);
  assert.equal(hasPermission('CHECKIN_OPERATOR', PERMISSIONS.PARTICIPANTS_VIEW), false);
  assert.equal(hasPermission('CHECKIN_OPERATOR', PERMISSIONS.CHECKIN_REPORTS_VIEW), false);
  assert.equal(hasPermission('ADMIN', PERMISSIONS.CHECKIN_REPORTS_VIEW), true);
  assert.equal(hasPermission('CHECKIN_OPERATOR', PERMISSIONS.STAGE_OPERATE), false);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.STAGE_OPERATE), true);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.DRAW_OPERATE), false);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.LEADERBOARD_VIEW), true);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.STAFF_MANAGE), false);
  assert.equal(hasPermission('unknown', PERMISSIONS.STAGE_OPERATE), false);
});

test('frontend navigation permissions match the backend policy for every role and capability', () => {
  assert.deepEqual(frontendPermissions, PERMISSIONS);
  for (const role of ['ADMIN', 'CHECKIN_OPERATOR', 'GAME_OPERATOR', 'STAGE_OPERATOR']) {
    for (const permission of Object.values(PERMISSIONS)) {
      assert.equal(frontendCan(role, permission), hasPermission(role, permission), `${role} / ${permission}`);
    }
  }
});
