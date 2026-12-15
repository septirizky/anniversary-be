import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testUri = new URL(configuredUri); testUri.pathname = `/bdg_anniversary_stage9_test_${process.pid}`;
process.env.NODE_ENV = 'test'; process.env.MONGODB_URI = testUri.toString(); process.env.SESSION_SECRET = randomBytes(48).toString('hex'); process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN; const password = 'Stage9-Integration-Passphrase-47!';
const mongoose = (await import('mongoose')).default;
const databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
let app; let request; let StaffUser; let Invitation; let Participant; let Character; let GameResult; let QuizResult; let LeaderboardEntry; let sessionStore; let accounts = []; let participants = []; let participantTokens = []; let invitation; let characters = []; let gameSessions = []; let agents = {};
if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, invitationModule, participantModule, characterModule, gameResultModule, quizResultModule, entryModule, sessionModule, authModule] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/GameResult.js'), import('../src/models/QuizResult.js'), import('../src/models/LeaderboardEntry.js'), import('../src/config/session.js'), import('../src/modules/auth/auth.service.js'),
  ]);
  request = supertestModule.default; app = appModule.createApp(); StaffUser = staffModule.StaffUser; Invitation = invitationModule.Invitation; Participant = participantModule.Participant; Character = characterModule.Character; GameResult = gameResultModule.GameResult; QuizResult = quizResultModule.QuizResult; LeaderboardEntry = entryModule.LeaderboardEntry; sessionStore = sessionModule.sessionStore;
  const passwordHash = await authModule.hashPassword(password);
  accounts = await StaffUser.insertMany(['ADMIN', 'GAME_OPERATOR', 'STAGE_OPERATOR', 'CHECKIN_OPERATOR'].map((role) => ({ username: `stage9-${role.toLowerCase()}-${process.pid}`, displayName: `Stage 9 ${role}`, passwordHash, role })));
  const invitations = await Invitation.insertMany([0, 1, 2, 3].map((index) => ({ tokenHash: randomBytes(32).toString('hex'), invitationCode: `ST9${process.pid}${index}`, recipientName: 'Stage 9', recipientPhone: `+628100000${process.pid}${index}`, status: 'ATTENDING', registeredParticipantCount: 1 })));
  invitation = invitations;
  characters = await Character.insertMany([0, 1, 2, 3].map((index) => ({ code: `ST9-${process.pid}-${index}`, name: `Stage9 Seafood ${index}`, category: 'FISH' })));
  participantTokens = invitations.map(() => randomBytes(32).toString('base64url'));
  participants = await Participant.insertMany(invitations.map((row, index) => ({
    participantCode: `ST9-${process.pid}-${index}`, invitationId: row._id, attendeeIndex: 0,
    fullName: `Leaderboard Guest ${index}`, characterId: characters[index]._id,
    ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: createHash('sha256').update(participantTokens[index]).digest('hex'),
    ...(index < 3 ? { checkIn: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: accounts[0]._id } } : {}),
  })));
  gameSessions = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  await GameResult.create([{ gameSessionId: gameSessions[0], eventSessionId: gameSessions[0], participantId: participants[0]._id, gameType: 'SEAFOOD_HUNTER', score: 30, catchCount: 2, startedAt: new Date('2026-12-04T08:00:00Z'), endedAt: new Date('2026-12-04T09:00:00Z'), validationStatus: 'ACCEPTED' }, { gameSessionId: gameSessions[1], eventSessionId: gameSessions[1], participantId: participants[1]._id, gameType: 'SEAFOOD_HUNTER', score: 20, catchCount: 1, startedAt: new Date('2026-12-04T08:00:00Z'), endedAt: new Date('2026-12-04T10:00:00Z'), validationStatus: 'ACCEPTED' }]);
  await QuizResult.create([{ quizSessionId: new mongoose.Types.ObjectId(), participantId: participants[0]._id, score: 10, correctCount: 1, answerCount: 1, finalizedAt: new Date('2026-12-04T11:00:00Z') }, { quizSessionId: new mongoose.Types.ObjectId(), participantId: participants[1]._id, score: 20, correctCount: 1, answerCount: 1, finalizedAt: new Date('2026-12-04T10:30:00Z') }]);
  for (const account of accounts) { const agent = request.agent(app); const login = await agent.post('/api/auth/login').set('Origin', origin).send({ username: account.username, password }); assert.equal(login.status, 200); agents[account.role] = agent; }
}
before(async () => { if (databaseAvailable) await Promise.all([StaffUser, Invitation, Participant, Character, GameResult, QuizResult, LeaderboardEntry].map((model) => model.init())); });
after(async () => { if (!databaseAvailable) return; await LeaderboardEntry.deleteMany({ participantId: { $in: participants.map((row) => row._id) } }); await GameResult.deleteMany({ participantId: { $in: participants.map((row) => row._id) } }); await QuizResult.deleteMany({ participantId: { $in: participants.map((row) => row._id) } }); await Participant.deleteMany({ _id: { $in: participants.map((row) => row._id) } }); await Invitation.deleteMany({ _id: { $in: invitation.map((row) => row._id) } }); await Character.deleteMany({ _id: { $in: characters.map((row) => row._id) } }); await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((row) => String(row._id)) } }); await StaffUser.deleteMany({ _id: { $in: accounts.map((row) => row._id) } }); await sessionStore.close(); await mongoose.disconnect(); });

test('leaderboard aggregates persisted results once, filters ineligible participants, exposes safe stage snapshot and enforces Admin access', { skip: databaseAvailable ? false : 'MongoDB unavailable; Stage 9 integration tests require active MongoDB' }, async (t) => {
  await t.test('total, per-game points, deterministic tie-break and no-score eligibility stats', async () => {
    assert.equal((await agents.GAME_OPERATOR.get('/api/leaderboard/rankings')).status, 403); assert.equal((await agents.CHECKIN_OPERATOR.get('/api/leaderboard/stats')).status, 403);
    const response = await agents.ADMIN.get('/api/leaderboard/rankings?limit=100'); assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data.entries.length, 2); const [quizTieWinner, firstResult] = response.body.data.entries;
    assert.equal(quizTieWinner.participantId, String(participants[1]._id)); assert.equal(firstResult.totalScore, 40); assert.equal(firstResult.seafoodHunterScore, 30); assert.equal(firstResult.quizBattleScore, 10);
    const stats = await agents.ADMIN.get('/api/leaderboard/stats'); assert.equal(stats.body.data.participantsWithoutScore, 1); assert.equal(stats.body.data.totalPoints, 80);
    const secondRead = await agents.ADMIN.get('/api/leaderboard/rankings?limit=100'); assert.equal(secondRead.body.data.entries[1].totalScore, 40);
    assert.equal(await LeaderboardEntry.countDocuments({ participantId: participants[0]._id }), 1);
  });
  await t.test('stage endpoint returns top 10 only and rejects unauthenticated requests; public payload omits contact fields', async () => {
    assert.equal((await request(app).get('/api/leaderboard/stage/top10')).status, 401);
    assert.equal((await agents.GAME_OPERATOR.get('/api/leaderboard/stage/top10')).status, 403);
    const response = await agents.STAGE_OPERATOR.get('/api/leaderboard/stage/top10'); assert.equal(response.status, 200); assert.equal(response.body.data.top10.length, 2);
    assert.equal(JSON.stringify(response.body.data).includes('phone'), false); assert.equal(JSON.stringify(response.body.data).includes('sourceResults'), false);
  });
  await t.test('participant receives its own score snapshot and Admin can inspect source results', async () => {
    const own = await request(app).get('/api/leaderboard/me').set('Authorization', `Participant ${participantTokens[0]}`); assert.equal(own.status, 200); assert.equal(own.body.data.participant.totalScore, 40); assert.equal('sourceResults' in own.body.data.participant, false);
    const detail = await agents.ADMIN.get(`/api/leaderboard/participants/${participants[0]._id}`); assert.equal(detail.status, 200); assert.equal(detail.body.data.participant.sourceResults.length, 2);
  });
  await t.test('recalculate endpoint is idempotent and duplicate result insertion is blocked by source unique index', async () => {
    const first = await agents.ADMIN.post('/api/leaderboard/recalculate').set('Origin', origin); const second = await agents.ADMIN.post('/api/leaderboard/recalculate').set('Origin', origin);
    assert.equal(first.status, 200); assert.equal(second.status, 200); assert.equal(await LeaderboardEntry.countDocuments({ participantId: participants[0]._id }), 1);
    await assert.rejects(GameResult.create({ gameSessionId: gameSessions[0], eventSessionId: gameSessions[0], participantId: participants[0]._id, gameType: 'SEAFOOD_HUNTER', score: 300, catchCount: 5, startedAt: new Date(), endedAt: new Date(), validationStatus: 'ACCEPTED' }));
  });
});
