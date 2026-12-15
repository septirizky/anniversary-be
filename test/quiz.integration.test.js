import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_quiz_test_${process.pid}`;
const testUri = new URL(configuredUri); testUri.pathname = `/${testDatabaseName}`;
process.env.NODE_ENV = 'test'; process.env.MONGODB_URI = testUri.toString(); process.env.SESSION_SECRET = randomBytes(48).toString('hex'); process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN; const password = 'Quiz-Integration-Passphrase-91!';
const mongoose = (await import('mongoose')).default;
const databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
let request; let app; let StaffUser; let Invitation; let Participant; let Character; let AuditLog; let Quiz; let QuizQuestion; let QuizSession; let QuizAnswer; let QuizResult; let sessionStore; let hashPassword;
let accounts = []; let participants = []; let characters = []; let tokens = []; let invitation; let agents = {};
if (databaseAvailable) {
  const [supertest, appModule, staff, invitationModel, participantModel, characterModel, audit, auth, session, quizModel, questionModel, quizSessionModel, answerModel, resultModel] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/AuditLog.js'), import('../src/modules/auth/auth.service.js'), import('../src/config/session.js'), import('../src/models/Quiz.js'), import('../src/models/QuizQuestion.js'), import('../src/models/QuizSession.js'), import('../src/models/QuizAnswer.js'), import('../src/models/QuizResult.js'),
  ]);
  request = supertest.default; app = appModule.createApp(); StaffUser = staff.StaffUser; Invitation = invitationModel.Invitation; Participant = participantModel.Participant; Character = characterModel.Character; AuditLog = audit.AuditLog; hashPassword = auth.hashPassword; sessionStore = session.sessionStore; Quiz = quizModel.Quiz; QuizQuestion = questionModel.QuizQuestion; QuizSession = quizSessionModel.QuizSession; QuizAnswer = answerModel.QuizAnswer; QuizResult = resultModel.QuizResult;
}

async function login(role) {
  const user = accounts.find((item) => item.role === role); const agent = request.agent(app);
  const result = await agent.post('/api/auth/login').set('Origin', origin).send({ username: user.username, password }); assert.equal(result.status, 200); return agent;
}
const auth = (index = 0) => ({ Authorization: `Participant ${tokens[index]}` });
before(async () => {
  if (!databaseAvailable) return;
  await Promise.all([StaffUser, Invitation, Participant, Character, Quiz, QuizQuestion, QuizSession, QuizAnswer, QuizResult].map((model) => model.init()));
  const passwordHash = await hashPassword(password);
  accounts = await StaffUser.insertMany(['ADMIN', 'GAME_OPERATOR', 'CHECKIN_OPERATOR', 'STAGE_OPERATOR'].map((role) => ({ username: `quiz-${role.toLowerCase()}-${process.pid}`, displayName: `Quiz ${role}`, passwordHash, role })));
  characters = await Character.insertMany([0, 1, 2].map((n) => ({ code: `QUIZ-${process.pid}-${n}`, name: `Quiz Fish ${n}`, category: 'FISH' })));
  invitation = await Invitation.create({ tokenHash: randomBytes(32).toString('hex'), invitationCode: `QUIZ${process.pid}`, recipientName: 'Quiz Guest', recipientPhone: '+628111111111', status: 'ATTENDING', registeredParticipantCount: 2 });
  tokens = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')];
  const digest = (token) => createHash('sha256').update(token).digest('hex');
  participants = await Participant.insertMany([
    { participantCode: `QUIZ-READY-${process.pid}`, invitationId: invitation._id, attendeeIndex: 0, fullName: 'Checked Quiz Guest', characterId: characters[0]._id, ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: digest(tokens[0]), checkIn: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: accounts[0]._id } },
    { participantCode: `QUIZ-OTHER-${process.pid}`, invitationId: invitation._id, attendeeIndex: 1, fullName: 'Second Quiz Guest', characterId: characters[1]._id, ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: digest(tokens[1]), checkIn: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: accounts[0]._id } },
  ]);
  const uninvited = await Invitation.create({ tokenHash: randomBytes(32).toString('hex'), invitationCode: `QUIZN${process.pid}`, recipientName: 'Not Checked', recipientPhone: '+628122222222', status: 'ATTENDING', registeredParticipantCount: 1 });
  await Participant.create({ participantCode: `QUIZ-NOCHECK-${process.pid}`, invitationId: uninvited._id, attendeeIndex: 0, fullName: 'Not Checked', characterId: characters[2]._id, ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: digest(tokens[2]) });
  agents.admin = await login('ADMIN'); agents.game = await login('GAME_OPERATOR'); agents.checkin = await login('CHECKIN_OPERATOR'); agents.stage = await login('STAGE_OPERATOR');
});
after(async () => {
  if (!databaseAvailable) return;
  await QuizAnswer.deleteMany({}); await QuizResult.deleteMany({}); await QuizSession.deleteMany({ createdBy: { $in: accounts.map((a) => a._id) } });
  await QuizQuestion.deleteMany({}); await Quiz.deleteMany({ createdBy: { $in: accounts.map((a) => a._id) } });
  await Participant.deleteMany({ participantCode: new RegExp(`^QUIZ-.*-${process.pid}$`) }); await Invitation.deleteMany({ invitationCode: new RegExp(`^QUIZN?${process.pid}$`) }); await Character.deleteMany({ code: new RegExp(`^QUIZ-${process.pid}-`) });
  await AuditLog.deleteMany({ actorUserId: { $in: accounts.map((a) => a._id) } }); await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((a) => String(a._id)) } });
  await StaffUser.deleteMany({ _id: { $in: accounts.map((a) => a._id) } }); await sessionStore.close(); await mongoose.disconnect();
});

test('Quiz Battle CRUD, RBAC, server deadline/scoring, dedupe, reconnect and closed-answer visibility', { skip: databaseAvailable ? false : 'MongoDB unavailable; Quiz integration scenarios require a database connection' }, async (t) => {
  let quizId; let quizSessionId; let firstQuestionId;
  await t.test('Admin alone manages quiz content; Game Operator alone operates sessions', async () => {
    assert.equal((await request(app).get('/api/admin/quizzes')).status, 401);
    assert.equal((await agents.game.get('/api/admin/quizzes')).status, 403);
    assert.equal((await agents.checkin.get('/api/quiz/operator/state')).status, 403);
    assert.equal((await agents.stage.post('/api/quiz/operator/sessions')).status, 403);
    const created = await agents.admin.post('/api/admin/quizzes').set('Origin', origin).send({ title: 'Quiz integration', description: 'Test flow' }); assert.equal(created.status, 201, JSON.stringify(created.body)); quizId = created.body.data._id;
    const activated = await agents.admin.patch(`/api/admin/quizzes/${quizId}`).set('Origin', origin).send({ status: 'ACTIVE' }); assert.equal(activated.status, 200);
    const first = await agents.admin.post(`/api/admin/quizzes/${quizId}/questions`).set('Origin', origin).send({ questionText: 'Ibukota Indonesia?', options: [{ key: 'A', text: 'Jakarta' }, { key: 'B', text: 'Bandung' }], correctOptionKey: 'A', timeLimitSeconds: 20, points: 100, speedBonusMax: 50, displayOrder: 0, isActive: true }); assert.equal(first.status, 201, JSON.stringify(first.body)); firstQuestionId = first.body.data._id;
    const second = await agents.admin.post(`/api/admin/quizzes/${quizId}/questions`).set('Origin', origin).send({ questionText: 'Warna langit cerah?', options: [{ key: 'A', text: 'Hijau' }, { key: 'B', text: 'Biru' }], correctOptionKey: 'B', timeLimitSeconds: 20, points: 100, speedBonusMax: 50, displayOrder: 1, isActive: true }); assert.equal(second.status, 201);
    const deactivate = await agents.admin.patch(`/api/admin/quizzes/questions/${second.body.data._id}`).set('Origin', origin).send({ isActive: false }); assert.equal(deactivate.status, 200);
    const reactivate = await agents.admin.patch(`/api/admin/quizzes/questions/${second.body.data._id}`).set('Origin', origin).send({ isActive: true }); assert.equal(reactivate.status, 200);
  });
  await t.test('unchecked participant cannot join; Game Operator opens and starts a session', async () => {
    const denied = await request(app).get('/api/quiz/state').set(auth(2)); assert.equal(denied.status, 403);
    const ready = await agents.game.post('/api/quiz/operator/sessions').set('Origin', origin).send({ quizId }); assert.equal(ready.status, 201, JSON.stringify(ready.body)); quizSessionId = ready.body.data._id; assert.equal(ready.body.data.status, 'DRAFT');
    const markedReady = await agents.game.post(`/api/quiz/operator/sessions/${quizSessionId}/ready`).set('Origin', origin); assert.equal(markedReady.status, 200); assert.equal(markedReady.body.data.status, 'READY');
    const started = await agents.game.post(`/api/quiz/operator/sessions/${quizSessionId}/start`).set('Origin', origin); assert.equal(started.status, 200, JSON.stringify(started.body));
  });
  await t.test('participant answer acceptance hides correctness until close, rejects duplicate and supports reconnect', async () => {
    const state = await request(app).get('/api/quiz/state').set(auth()); assert.equal(state.status, 200); assert.equal(state.body.data.current.status, 'ACTIVE');
    assert.equal(JSON.stringify(state.body.data).includes('correctOptionKey'), false);
    const eventId = randomUUID(); const answer = await request(app).post(`/api/quiz/sessions/${quizSessionId}/answers`).set('Origin', origin).set(auth()).send({ eventId, selectedOptionKey: 'A' }); assert.equal(answer.status, 200, JSON.stringify(answer.body)); assert.equal(answer.body.data.accepted, true); assert.equal('scoreAwarded' in answer.body.data, false);
    const acceptedRecord = await QuizAnswer.findOne({ quizSessionId, participantId: participants[0]._id }); assert.equal(acceptedRecord.awardedPoints, 100 + Math.floor(50 * Math.max(0, 1 - acceptedRecord.responseTimeMs / 20_000)));
    const dup = await request(app).post(`/api/quiz/sessions/${quizSessionId}/answers`).set('Origin', origin).set(auth()).send({ eventId: randomUUID(), selectedOptionKey: 'B' }); assert.equal(dup.status, 409); assert.equal(dup.body.error.code, 'QUIZ_ANSWER_DUPLICATE');
    const wrong = await request(app).post(`/api/quiz/sessions/${quizSessionId}/answers`).set('Origin', origin).set(auth(1)).send({ eventId: randomUUID(), selectedOptionKey: 'B' }); assert.equal(wrong.status, 200); assert.equal(wrong.body.data.accepted, true);
    const wrongRecord = await QuizAnswer.findOne({ quizSessionId, participantId: participants[1]._id }); assert.equal(wrongRecord.isCorrect, false); assert.equal(wrongRecord.awardedPoints, 0);
    const earlyState = await request(app).get('/api/quiz/state').set(auth()); assert.equal(earlyState.body.data.current.answer.accepted, true); assert.equal('isCorrect' in earlyState.body.data.current.answer, false);
    const closed = await agents.game.post(`/api/quiz/operator/sessions/${quizSessionId}/close-question`).set('Origin', origin); assert.equal(closed.status, 200);
    const stage = await agents.stage.get('/api/stage/quiz/state'); assert.equal(stage.status, 200); assert.equal(stage.body.data.current.status, 'CLOSED'); assert.equal(stage.body.data.current.question.correctOptionKey, 'A');
    const reconnect = await request(app).get('/api/quiz/state').set(auth()); assert.equal(reconnect.status, 200); assert.equal(reconnect.body.data.current.answer.isCorrect, true); assert.equal(reconnect.body.data.current.answer.scoreAwarded >= 100, true);
    const wrongReconnect = await request(app).get('/api/quiz/state').set(auth(1)); assert.equal(wrongReconnect.body.data.current.answer.isCorrect, false); assert.equal(wrongReconnect.body.data.current.answer.scoreAwarded, 0);
  });
  await t.test('server rejects late answers and finalizes session results', async () => {
    const next = await agents.game.post(`/api/quiz/operator/sessions/${quizSessionId}/next`).set('Origin', origin); assert.equal(next.status, 200); assert.equal(next.body.data.status, 'ACTIVE');
    await QuizSession.updateOne({ _id: quizSessionId }, { $set: { currentQuestionEndsAt: new Date(Date.now() - 1000) } });
    const late = await request(app).post(`/api/quiz/sessions/${quizSessionId}/answers`).set('Origin', origin).set(auth()).send({ eventId: randomUUID(), selectedOptionKey: 'A' }); assert.equal(late.status, 409);
    const finished = await agents.game.post(`/api/quiz/operator/sessions/${quizSessionId}/next`).set('Origin', origin); assert.equal(finished.status, 200); assert.equal(finished.body.data.status, 'COMPLETED');
    const results = await agents.game.get(`/api/quiz/operator/sessions/${quizSessionId}/results`); assert.equal(results.status, 200); assert.equal(results.body.data.results.length, 2);
    const result = results.body.data.results.find((item) => String(item.participantId._id) === String(participants[0]._id)); assert.equal(result.score >= 100, true); assert.equal(result.correctCount, 1);
    const participantFinished = await request(app).get('/api/quiz/state').set(auth()); assert.equal(participantFinished.body.data.status, 'COMPLETED');
  });
});
