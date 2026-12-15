import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SEAFOOD_CHARACTER_BY_ID, SEAFOOD_HUNTER_CONFIG } from '../src/modules/games/seafoodHunter.config.js';
import { hasPermission, PERMISSIONS } from '../src/modules/auth/permissions.js';

test('Seafood Hunter server catalogue owns the documented score table and duration', () => {
  assert.equal(SEAFOOD_HUNTER_CONFIG.durationSeconds, 60);
  assert.equal(SEAFOOD_HUNTER_CONFIG.calibrationSeconds, 0);
  assert.equal(SEAFOOD_HUNTER_CONFIG.countdownSeconds, 3);
  assert.equal(SEAFOOD_HUNTER_CONFIG.resultsSeconds, 20);
  assert.deepEqual(Object.fromEntries(SEAFOOD_HUNTER_CONFIG.characters.map(({ id, points }) => [id, points])), {
    SHRIMP: 10, FISH: 15, SHELL: 20, CRAB: 25, LOBSTER: 30, GOLDEN_CRAB: 100, TRASH: -20,
  });
  assert.equal(SEAFOOD_CHARACTER_BY_ID.get('TRASH').points, -20);
});

test('Seafood Hunter operation remains available only to Admin and Game Operator', () => {
  assert.equal(hasPermission('ADMIN', PERMISSIONS.GAMES_OPERATE), true);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.GAMES_OPERATE), true);
  assert.equal(hasPermission('CHECKIN_OPERATOR', PERMISSIONS.GAMES_OPERATE), false);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.GAMES_OPERATE), false);
});
