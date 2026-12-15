import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_stage7_test_${process.pid}`;
const testUri = new URL(configuredUri); testUri.pathname = `/${testDatabaseName}`;
process.env.NODE_ENV = 'test'; process.env.MONGODB_URI = testUri.toString();
process.env.SESSION_SECRET = randomBytes(48).toString('hex'); process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN; const password = 'Stage7-Integration-Passphrase-91!';
let app; let request; let mongoose; let StaffUser; let Invitation; let Participant; let Character; let AuditLog; let GameSession; let GameScoreEvent; let GameResult; let sessionStore; let hashPassword;
let databaseAvailable = false; let accounts = []; let invitation; let characters = []; let participants = []; let participantTokens = []; let operators = {};

mongoose = (await import('mongoose')).default;
databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, inviteModule, participantModule, characterModule, auditModule, authModule, sessionModule, gameSessionModule, eventModule, resultModule] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/AuditLog.js'), import('../src/modules/auth/auth.service.js'), import('../src/config/session.js'), import('../src/models/GameSession.js'), import('../src/models/GameScoreEvent.js'), import('../src/models/GameResult.js'),
  ]);
  request = supertestModule.default; app = appModule.createApp(); StaffUser = staffModule.StaffUser; Invitation = inviteModule.Invitation; Participant = participantModule.Participant; Character = characterModule.Character; AuditLog = auditModule.AuditLog; hashPassword = authModule.hashPassword; sessionStore = sessionModule.sessionStore; GameSession = gameSessionModule.GameSession; GameScoreEvent = eventModule.GameScoreEvent; GameResult = resultModule.GameResult;
}

before(async () => {
  if (!databaseAvailable) return;
  await Promise.all([StaffUser, Invitation, Participant, Character, GameSession, GameScoreEvent, GameResult].map((model) => model.init()));
  const passwordHash = await hashPassword(password);
  accounts = await StaffUser.insertMany(['ADMIN', 'GAME_OPERATOR', 'CHECKIN_OPERATOR', 'STAGE_OPERATOR'].map((role) => ({ username: `stage7-${role.toLowerCase()}-${process.pid}`, displayName: `Stage7 ${role}`, passwordHash, role })));
  characters = await Character.insertMany(['A', 'B', 'C'].map((suffix) => ({ code: `ST7-${process.pid}-${suffix}`, name: `Stage 7 Fish ${suffix}`, category: 'FISH' })));
  invitation = await Invitation.create({ tokenHash: randomBytes(32).toString('hex'), invitationCode: `ST7${process.pid}`, recipientName: 'Stage7 Guest', recipientPhone: '+6281112345678', status: 'ATTENDING', registeredParticipantCount: 2 });
  participantTokens = Array.from({ length: 3 }, () => randomBytes(32).toString('base64url'));
  participants = await Participant.insertMany([
    { participantCode: `ST7-CHECKED-${process.pid}`, invitationId: invitation._id, attendeeIndex: 0, fullName: 'Checked Guest', characterId: characters[0]._id, ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: (await import('node:crypto')).createHash('sha256').update(participantTokens[0]).digest('hex'), checkIn: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: accounts[0]._id } },
    { participantCode: `ST7-NOTCHECKED-${process.pid}`, invitationId: invitation._id, attendeeIndex: 1, fullName: 'Not Checked Guest', characterId: characters[1]._id, ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: (await import('node:crypto')).createHash('sha256').update(participantTokens[1]).digest('hex') },
  ]);
  operators.admin = await login('ADMIN'); operators.game = await login('GAME_OPERATOR'); operators.checkin = await login('CHECKIN_OPERATOR'); operators.stage = await login('STAGE_OPERATOR');
});

after(async () => {
  if (!databaseAvailable) return;
  const ids = await GameSession.find({ $or: [{ participantId: { $in: participants.map((item) => item._id) } }, { createdBy: { $in: accounts.map((item) => item._id) } }] }).distinct('_id');
  await GameScoreEvent.deleteMany({ gameSessionId: { $in: ids } }); await GameResult.deleteMany({ gameSessionId: { $in: ids } }); await GameSession.deleteMany({ $or: [{ _id: { $in: ids } }, { parentSessionId: { $in: ids } }] });
  await Participant.deleteMany({ _id: { $in: participants.map((item) => item._id) } }); await Invitation.deleteMany({ _id: invitation?._id }); await Character.deleteMany({ _id: { $in: characters.map((item) => item._id) } });
  await AuditLog.deleteMany({ $or: [{ actorUserId: { $in: accounts.map((item) => item._id) } }, { entityType: 'gameSession' }] });
  await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((item) => String(item._id)) } });
  await StaffUser.deleteMany({ _id: { $in: accounts.map((item) => item._id) } }); await sessionStore.close(); await mongoose.disconnect();
});

async function login(role) {
  const user = accounts.find((item) => item.role === role); const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').set('Origin', origin).send({ username: user.username, password }); assert.equal(response.status, 200); return agent;
}

const participantAuth = (index = 0) => ({ Authorization: `Participant ${participantTokens[index]}` });

test('Seafood Hunter sessions and score events use check-in, role, timing, idempotency and server points', { skip: databaseAvailable ? false : 'MongoDB unavailable; Stage 7 integration tests require MongoDB transactions' }, async (t) => {
  await t.test('staff operator controls are authenticated and limited to Game Operator/Admin', async () => {
    assert.equal((await request(app).get('/api/games/seafood-hunter/operator/session')).status, 401);
    assert.equal((await operators.checkin.get('/api/games/seafood-hunter/operator/session')).status, 403);
    assert.equal((await operators.stage.get('/api/games/seafood-hunter/operator/session')).status, 403);
    assert.equal((await operators.game.get('/api/games/seafood-hunter/operator/session')).status, 200);
    assert.equal((await operators.admin.get('/api/games/seafood-hunter/operator/session')).status, 200);
    assert.equal((await request(app).get('/api/games/seafood-hunter/participant')).status, 401);
  });

  await t.test('game stays closed until operator opens it and un-checked-in participants are refused', async () => {
    const denied = await request(app).post('/api/games/seafood-hunter/sessions').set(participantAuth(1)).set('Origin', origin).send({});
    assert.equal(denied.status, 403); assert.equal(denied.body.error.code, 'GAME_CHECKIN_REQUIRED');
    const opened = await operators.game.post('/api/games/seafood-hunter/operator/session/open').set('Origin', origin);
    assert.equal(opened.status, 201); assert.equal(opened.body.data.session.status, 'ACTIVE');
  });

  await t.test('checked-in participant receives server session; refresh does not create concurrent active session', async () => {
    const created = await request(app).post('/api/games/seafood-hunter/sessions').set(participantAuth()).set('Origin', origin).send({});
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.session.status, 'PENDING');
    assert.equal(created.body.data.session.durationSeconds, 210);
    assert.equal(created.body.data.session.targets.length, 8);
    assert.equal(created.body.data.session.score, 0);
    assert.equal(new Date(created.body.data.session.startsAt).getTime() - Date.now() > 39_000, true);
    assert.equal(new Date(created.body.data.session.endsAt).getTime() - new Date(created.body.data.session.startsAt).getTime(), 210_000);
    assert.equal(new Date(created.body.data.session.resultsEndsAt).getTime() - new Date(created.body.data.session.endsAt).getTime(), 20_000);
    const sessionId = created.body.data.session.id;
    const simultaneous = await Promise.all(Array.from({ length: 3 }, () => request(app).post('/api/games/seafood-hunter/sessions').set(participantAuth()).set('Origin', origin).send({})));
    assert.equal(simultaneous.every((response) => response.status === 201 && response.body.data.session.id === sessionId), true);
    assert.equal(await GameSession.countDocuments({ participantId: participants[0]._id, status: 'PENDING' }), 1);
    const pendingState = await request(app).get('/api/games/seafood-hunter/sessions/current').set(participantAuth());
    const prematureTarget = pendingState.body.data.session.targets[0];
    const prematureCatch = await request(app).post(`/api/games/seafood-hunter/sessions/${sessionId}/events`).set(participantAuth()).set('Origin', origin).send({ eventId: randomUUID(), targetId: prematureTarget.targetId, nonce: prematureTarget.nonce, characterId: prematureTarget.characterId });
    assert.equal(prematureCatch.status, 409); assert.equal(prematureCatch.body.error.code, 'GAME_SESSION_NOT_RUNNING');
  });

  await t.test('server calculates configured score, rejects duplicate and manipulated score payloads', async () => {
    const active = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participants[0]._id, status: 'PENDING' }).select('+targets.nonceHash');
    active.status = 'ACTIVE'; active.startsAt = new Date(Date.now() - 1000); active.endsAt = new Date(Date.now() + 210_000); active.resultsEndsAt = new Date(Date.now() + 230_000);
    for (const target of active.targets) target.expiresAt = active.endsAt;
    await active.save();
    const state = await request(app).get('/api/games/seafood-hunter/sessions/current').set(participantAuth());
    assert.equal(state.status, 200);
    const target = state.body.data.session.targets[0];
    const eventId = randomUUID(); const body = { eventId, targetId: target.targetId, nonce: target.nonce, characterId: target.characterId };
    const points = { SHRIMP: 10, FISH: 15, SHELL: 20, CRAB: 25, LOBSTER: 30, GOLDEN_CRAB: 100, TRASH: -20 }[target.characterId];
    const accepted = await request(app).post(`/api/games/seafood-hunter/sessions/${active.id}/events`).set(participantAuth()).set('Origin', origin).send(body);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body)); assert.equal(accepted.body.data.points, points); assert.equal(accepted.body.data.score, points);
    const duplicate = await request(app).post(`/api/games/seafood-hunter/sessions/${active.id}/events`).set(participantAuth()).set('Origin', origin).send(body);
    assert.equal(duplicate.status, 409); assert.equal(duplicate.body.error.code, 'GAME_EVENT_DUPLICATE');
    const invalidTarget = await request(app).post(`/api/games/seafood-hunter/sessions/${active.id}/events`).set(participantAuth()).set('Origin', origin).send({ ...body, eventId: randomUUID(), nonce: randomBytes(32).toString('base64url') });
    assert.equal(invalidTarget.status, 422); assert.equal(invalidTarget.body.error.code, 'GAME_RESULT_REJECTED');
    const manipulated = await request(app).post(`/api/games/seafood-hunter/sessions/${active.id}/events`).set(participantAuth()).set('Origin', origin).send({ ...body, eventId: randomUUID(), score: 999999 });
    assert.equal(manipulated.status, 400);
    const updated = await GameSession.findById(active._id); assert.equal(updated.score, points); assert.equal(updated.catchCount, 1);
    assert.equal(await GameScoreEvent.countDocuments({ gameSessionId: active._id, status: 'ACCEPTED' }), 1);
  });

  await t.test('concurrent claims of one target award at most one score and expiry rejects further events', async () => {
    const state = await request(app).get('/api/games/seafood-hunter/sessions/current').set(participantAuth());
    const active = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participants[0]._id, status: 'ACTIVE' }).select('+targets.nonceHash');
    const target = state.body.data.session.targets[0]; const startingScore = active.score;
    active.lastCatchAt = new Date(Date.now() - 1000); await active.save();
    const submit = () => request(app).post(`/api/games/seafood-hunter/sessions/${active.id}/events`).set(participantAuth()).set('Origin', origin).send({ eventId: randomUUID(), targetId: target.targetId, nonce: target.nonce, characterId: target.characterId });
    const race = await Promise.all([submit(), submit()]); assert.equal(race.filter((result) => result.status === 200).length, 1);
    const fresh = await GameSession.findById(active._id); assert.equal(fresh.catchCount, 2); assert.notEqual(fresh.score, startingScore);
    fresh.endsAt = new Date(Date.now() - 1000); await fresh.save();
    const staleTarget = fresh.targets.find((item) => item.status === 'ISSUED');
    const ended = await request(app).post(`/api/games/seafood-hunter/sessions/${active.id}/events`).set(participantAuth()).set('Origin', origin).send({ eventId: randomUUID(), targetId: staleTarget.targetId, nonce: 'x'.repeat(43), characterId: staleTarget.characterId });
    assert.equal(ended.status, 409); assert.equal(ended.body.error.code, 'GAME_SESSION_NOT_RUNNING');
    await request(app).get('/api/games/seafood-hunter/sessions/current').set(participantAuth());
    const result = await GameResult.findOne({ gameSessionId: active._id }); assert.ok(result); assert.equal(result.score, fresh.score);
  });

  await t.test('operator close finalizes active sessions and preserves results', async () => {
    const eventSession = await GameSession.findOne({ scope: 'EVENT', status: 'ACTIVE' });
    const closed = await operators.game.post(`/api/games/seafood-hunter/operator/session/${eventSession.id}/close`).set('Origin', origin);
    assert.equal(closed.status, 200); assert.equal(closed.body.data.session.status, 'COMPLETED');
    const participantSession = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participants[0]._id }).sort({ createdAt: -1 });
    assert.ok(['EXPIRED', 'COMPLETED'].includes(participantSession.status));
    assert.equal((await operators.game.get('/api/games/seafood-hunter/operator/session')).body.data.results.length >= 1, true);
  });
});
