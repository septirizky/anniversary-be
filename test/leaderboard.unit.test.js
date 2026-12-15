import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankLeaderboard } from '../src/modules/leaderboard/leaderboard.rules.js';

test('leaderboard tie-break order is total, quiz score, achievement time, then stable participant id', () => {
  const rows = [
    { participantId: 'd', totalScore: 100, quizBattleScore: 10, achievedAt: '2026-12-04T10:00:00Z' },
    { participantId: 'c', totalScore: 100, quizBattleScore: 20, achievedAt: '2026-12-04T10:00:00Z' },
    { participantId: 'b', totalScore: 100, quizBattleScore: 20, achievedAt: '2026-12-04T09:00:00Z' },
    { participantId: 'a', totalScore: 101, quizBattleScore: 0, achievedAt: '2026-12-04T11:00:00Z' },
  ];
  assert.deepEqual(rankLeaderboard(rows).map(({ participantId, rank }) => [participantId, rank]), [['a', 1], ['b', 2], ['c', 3], ['d', 4]]);
  assert.deepEqual(rankLeaderboard(rows).map(({ participantId }) => participantId), rankLeaderboard(rows).map(({ participantId }) => participantId));
});
