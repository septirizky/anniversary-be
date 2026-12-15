import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasPermission, PERMISSIONS } from '../src/modules/auth/permissions.js';
import { calculateQuizPoints } from '../src/modules/quiz/quiz.scoring.js';
import { answerSchema, createQuestionSchema, updateQuestionSchema } from '../src/modules/quiz/quiz.schemas.js';

test('quiz speed bonus uses server elapsed time and is clamped to the configured window', () => {
  assert.equal(calculateQuizPoints({ correct: true, elapsedMs: 0, timeLimitSeconds: 20 }), 150);
  assert.equal(calculateQuizPoints({ correct: true, elapsedMs: 10_000, timeLimitSeconds: 20 }), 125);
  assert.equal(calculateQuizPoints({ correct: true, elapsedMs: 20_000, timeLimitSeconds: 20 }), 100);
  assert.equal(calculateQuizPoints({ correct: true, elapsedMs: 22_000, timeLimitSeconds: 20 }), 100);
  assert.equal(calculateQuizPoints({ correct: false, elapsedMs: 0, timeLimitSeconds: 20 }), 0);
});

test('quiz permission split keeps quiz content Admin-only and operations Game Operator/Admin-only', () => {
  assert.equal(hasPermission('ADMIN', PERMISSIONS.QUIZ_CONTENT_MANAGE), true);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.QUIZ_CONTENT_MANAGE), false);
  assert.equal(hasPermission('CHECKIN_OPERATOR', PERMISSIONS.QUIZ_CONTENT_MANAGE), false);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.QUIZ_CONTENT_MANAGE), false);
  assert.equal(hasPermission('GAME_OPERATOR', PERMISSIONS.GAMES_OPERATE), true);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.GAMES_OPERATE), false);
  assert.equal(hasPermission('STAGE_OPERATOR', PERMISSIONS.STAGE_OPERATE), true);
});

test('quiz answer API rejects extra fields and question requires its correct choice in the options', () => {
  assert.equal(answerSchema.safeParse({ eventId: '3c72ca09-0afe-4af0-a5f0-5cce5c0d32e0', selectedOptionKey: 'A', score: 500 }).success, false);
  assert.equal(createQuestionSchema.safeParse({ questionText: 'Pertanyaan?', options: [{ key: 'A', text: 'Ya' }, { key: 'B', text: 'Tidak' }], correctOptionKey: 'C', timeLimitSeconds: 20, points: 100, speedBonusMax: 50, displayOrder: 0, isActive: true }).success, false);
  assert.equal(updateQuestionSchema.safeParse({ isActive: false }).success, true);
  assert.equal(createQuestionSchema.safeParse({ questionText: 'Pertanyaan?', options: [{ key: 'A', text: 'Ya' }, { key: 'B', text: 'Tidak' }], correctOptionKey: 'A', timeLimitSeconds: 10, points: 100, speedBonusMax: 50, displayOrder: 0, isActive: true }).success, false);
});
