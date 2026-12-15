import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emitLeaderboardSnapshot } from '../src/modules/leaderboard/leaderboard.realtime.js';

test('leaderboard snapshot is broadcast to the authorized stage and participant rooms', () => {
  const deliveries = [];
  const io = { to(room) { return { emit(event, payload) { deliveries.push({ room, event, payload }); } }; } };
  const payload = { version: 7, top10: [{ rank: 1, totalScore: 12 }] };
  emitLeaderboardSnapshot(io, payload);
  assert.deepEqual(deliveries, [
    { room: 'leaderboard:stage', event: 'leaderboard:updated', payload },
    { room: 'leaderboard:participants', event: 'leaderboard:updated', payload },
  ]);
  assert.doesNotThrow(() => emitLeaderboardSnapshot(null, payload));
});
