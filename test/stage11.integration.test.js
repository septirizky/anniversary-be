import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testUri = new URL(configuredUri); testUri.pathname = `/bdg_anniversary_stage11_test_${process.pid}`;
process.env.NODE_ENV = 'test'; process.env.MONGODB_URI = testUri.toString(); process.env.SESSION_SECRET = randomBytes(48).toString('hex'); process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN; const password = 'Stage11-Integration-Passphrase-63!';
const mongoose = (await import('mongoose')).default;
const databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
let request; let app; let StaffUser; let AuditLog; let StageControl; let Participant; let sessionStore; let accounts = []; let agents = {}; const staffCookies = {}; let participant; let participantToken;
if (databaseAvailable) {
  const [supertest, appModule, staffModule, auditModule, stageModule, participantModule, sessionModule, authModule] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/AuditLog.js'), import('../src/models/StageControl.js'), import('../src/models/Participant.js'), import('../src/config/session.js'), import('../src/modules/auth/auth.service.js'),
  ]);
  request = supertest.default; app = appModule.createApp(); StaffUser = staffModule.StaffUser; AuditLog = auditModule.AuditLog; StageControl = stageModule.StageControl; Participant = participantModule.Participant; sessionStore = sessionModule.sessionStore;
  const passwordHash = await authModule.hashPassword(password);
  accounts = await StaffUser.insertMany(['ADMIN', 'STAGE_OPERATOR', 'GAME_OPERATOR', 'CHECKIN_OPERATOR'].map((role) => ({ username: `stage11-${role.toLowerCase()}-${process.pid}`, displayName: `Stage 11 ${role}`, passwordHash, role })));
  for (const account of accounts) { const agent = request.agent(app); const login = await agent.post('/api/auth/login').set('Origin', origin).send({ username: account.username, password }); assert.equal(login.status, 200); agents[account.role] = agent; staffCookies[account.role] = login.headers['set-cookie']?.[0]?.split(';')[0]; }
  const token = randomBytes(32).toString('base64url'); const { createHash } = await import('node:crypto'); participantToken = token;
  participant = await Participant.create({ participantCode: `ST11-${process.pid}`, invitationId: new mongoose.Types.ObjectId(), attendeeIndex: 0, fullName: `Stage 11 Participant ${process.pid}`, characterId: new mongoose.Types.ObjectId(), ticketTokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'), participantAccessTokenHash: createHash('sha256').update(token).digest('hex'), checkIn: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: accounts[0]._id } });
}

before(async () => { if (databaseAvailable) await Promise.all([StaffUser, AuditLog, StageControl, Participant].map((model) => model.init())); });
after(async () => {
  if (!databaseAvailable) return;
  const stageOperatorId = accounts.find((account) => account.role === 'STAGE_OPERATOR')?._id;
  if (stageOperatorId) await StageControl.deleteMany({ scope: 'MAIN', updatedBy: stageOperatorId });
  if (participant?._id) await Participant.deleteOne({ _id: participant._id });
  await AuditLog.deleteMany({ actorUserId: { $in: accounts.map((account) => account._id) } });
  await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((account) => String(account._id)) } });
  await StaffUser.deleteMany({ _id: { $in: accounts.map((account) => account._id) } });
  await sessionStore.close(); await mongoose.disconnect();
});

test('Stage 11 multi-client Socket.IO authorization, dedupe, reveal confidentiality, and reconnect snapshot', { skip: databaseAvailable ? false : 'MongoDB unavailable; Stage 11 Socket.IO integration requires active MongoDB' }, async (t) => {
  const { io: connectSocket } = await import('../../client/node_modules/socket.io-client/build/esm/index.js');
  const { attachSocketServer, publishDrawUpdate, publishLeaderboardUpdate } = await import('../src/sockets/index.js');
  const httpServer = createServer(app); const socketServer = attachSocketServer(httpServer);
  await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(0, '127.0.0.1', resolve); });
  const address = httpServer.address(); const url = `http://127.0.0.1:${address.port}`; const sockets = [];
  const connectStaff = (role) => new Promise((resolve, reject) => { const socket = connectSocket(url, { transports: ['websocket'], extraHeaders: { cookie: staffCookies[role] } }); sockets.push(socket); socket.once('connect', () => resolve(socket)); socket.once('connect_error', reject); });
  const admin = await connectStaff('ADMIN'); const game = await connectStaff('GAME_OPERATOR'); const stageOperator = await connectStaff('STAGE_OPERATOR'); const stageDisplay = await connectStaff('STAGE_OPERATOR');
  const participantSocket = connectSocket(url, { transports: ['websocket'], auth: { participantAccessToken: participantToken } }); sockets.push(participantSocket);
  await new Promise((resolve, reject) => { participantSocket.once('connect', resolve); participantSocket.once('connect_error', reject); });
  t.after(async () => { for (const socket of sockets) socket.disconnect(); await new Promise((resolve) => socketServer.close(resolve)); });
  await t.test('stage selection is delivered only to Admin and Stage Operator clients and repeats are idempotent', async () => {
    const received = { admin: 0, game: 0, stage: 0, display: 0, participant: 0 };
    admin.on('stage:view-changed', () => received.admin++); game.on('stage:view-changed', () => received.game++); stageOperator.on('stage:view-changed', () => received.stage++); stageDisplay.on('stage:view-changed', () => received.display++); participantSocket.on('stage:view-changed', () => received.participant++);
    const change = await agents.STAGE_OPERATOR.patch('/api/stage/experience').set('Origin', origin).send({ activeView: 'QUIZ' }); assert.equal(change.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(received, { admin: 1, game: 0, stage: 1, display: 1, participant: 0 });
    const duplicate = await agents.STAGE_OPERATOR.patch('/api/stage/experience').set('Origin', origin).send({ activeView: 'QUIZ' }); assert.equal(duplicate.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 80)); assert.deepEqual(received, { admin: 1, game: 0, stage: 1, display: 1, participant: 0 });
  });
  await t.test('draw sockets receive no winner before reveal and display winner only after reveal event', async () => {
    const seen = { admin: [], game: [], stage: [], display: [], participant: [] };
    const animation = { admin: [], game: [], stage: [], display: [], participant: [] };
    for (const [key, socket] of Object.entries({ admin, game, stage: stageOperator, display: stageDisplay, participant: participantSocket })) socket.on('draw:winner-revealed', (payload) => seen[key].push(payload));
    for (const [key, socket] of Object.entries({ admin, game, stage: stageOperator, display: stageDisplay, participant: participantSocket })) socket.on('draw:animation-start', (payload) => animation[key].push(payload));
    publishDrawUpdate('draw:animation-start', { id: 'test-draw', status: 'WINNER_LOCKED', winner: null });
    await new Promise((resolve) => setTimeout(resolve, 80)); assert.deepEqual(seen, { admin: [], game: [], stage: [], display: [], participant: [] });
    for (const key of ['admin', 'game', 'stage', 'display']) assert.deepEqual(animation[key], [{ id: 'test-draw', status: 'WINNER_LOCKED', winner: null }]);
    assert.deepEqual(animation.participant, []);
    const winnerPayload = { id: 'test-draw', status: 'REVEALED', winner: { name: 'Only after reveal' } };
    publishDrawUpdate('draw:winner-revealed', winnerPayload); await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(seen.admin, [winnerPayload]); assert.deepEqual(seen.game, [winnerPayload]); assert.deepEqual(seen.stage, [winnerPayload]); assert.deepEqual(seen.display, [winnerPayload]); assert.deepEqual(seen.participant, []);
  });
  await t.test('leaderboard socket room excludes Game Operator and shares snapshot only with stage and participant clients', async () => {
    const received = { admin: [], game: [], stage: [], display: [], participant: [] };
    for (const [key, socket] of Object.entries({ admin, game, stage: stageOperator, display: stageDisplay, participant: participantSocket })) socket.on('leaderboard:updated', (payload) => received[key].push(payload));
    const snapshot = { version: 19, top10: [{ rank: 1, displayName: 'Public Display Name', totalScore: 100 }] };
    publishLeaderboardUpdate(snapshot); await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(received.admin, [snapshot]); assert.deepEqual(received.game, []); assert.deepEqual(received.stage, [snapshot]); assert.deepEqual(received.display, [snapshot]); assert.deepEqual(received.participant, [snapshot]);
  });
  await t.test('refresh and reconnect recover the persisted stage selection snapshot', async () => {
    const beforeRefresh = await agents.STAGE_OPERATOR.get('/api/stage/experience'); assert.equal(beforeRefresh.body.data.activeView, 'QUIZ');
    stageDisplay.disconnect();
    const refreshed = await agents.STAGE_OPERATOR.get('/api/stage/experience'); assert.equal(refreshed.body.data.activeView, 'QUIZ');
    const reconnected = await connectStaff('STAGE_OPERATOR');
    assert.equal(reconnected.connected, true);
    const reconnectSnapshot = await agents.STAGE_OPERATOR.get('/api/stage/experience'); assert.equal(reconnectSnapshot.body.data.activeView, 'QUIZ');
  });
});

test('Stage 11 admin overview and persisted stage controls enforce role boundaries', { skip: databaseAvailable ? false : 'MongoDB unavailable; Stage 11 integration tests require active MongoDB' }, async (t) => {
  await t.test('Admin overview returns MongoDB-backed operational summaries without participant contact fields', async () => {
    assert.equal((await request(app).get('/api/admin/dashboard/overview')).status, 401);
    assert.equal((await agents.GAME_OPERATOR.get('/api/admin/dashboard/overview')).status, 403);
    assert.equal((await agents.CHECKIN_OPERATOR.get('/api/admin/dashboard/overview')).status, 403);
    assert.equal((await agents.STAGE_OPERATOR.get('/api/admin/dashboard/overview')).status, 403);
    const response = await agents.ADMIN.get('/api/admin/dashboard/overview');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(typeof response.body.data.invitations.total, 'number');
    assert.equal(typeof response.body.data.participants.checkedIn, 'number');
    assert.equal(Array.isArray(response.body.data.recentActivity), true);
    assert.equal(JSON.stringify(response.body.data).includes('recipientPhone'), false);
  });
  await t.test('Stage Operator can persist and receive the current stage view; other operator roles are denied', async () => {
    assert.equal((await request(app).get('/api/stage/experience')).status, 401);
    assert.equal((await agents.GAME_OPERATOR.patch('/api/stage/experience').set('Origin', origin).send({ activeView: 'QUIZ' })).status, 403);
    assert.equal((await agents.CHECKIN_OPERATOR.get('/api/stage/experience')).status, 403);
    const saved = await agents.STAGE_OPERATOR.patch('/api/stage/experience').set('Origin', origin).send({ activeView: 'LEADERBOARD' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.activeView, 'LEADERBOARD');
    assert.equal((await agents.STAGE_OPERATOR.get('/api/stage/experience')).body.data.activeView, 'LEADERBOARD');
    assert.equal(await AuditLog.countDocuments({ actorUserId: accounts.find((account) => account.role === 'STAGE_OPERATOR')._id, action: 'STAGE_VIEW_CHANGED' }), 1);
    assert.equal((await agents.STAGE_OPERATOR.patch('/api/stage/experience').set('Origin', origin).send({ activeView: 'WINNER' })).status, 400);
  });
  await t.test('Lucky Draw operation belongs to Game Operator; Stage Operator is display-only', async () => {
    assert.equal((await agents.STAGE_OPERATOR.get('/api/lucky-draw/state')).status, 403);
    assert.equal((await agents.STAGE_OPERATOR.post('/api/lucky-draw/prepare').set('Origin', origin).send({})).status, 403);
    assert.equal((await agents.STAGE_OPERATOR.post(`/api/lucky-draw/${'0'.repeat(24)}/lock-winner`).set('Origin', origin).send({})).status, 403);
    assert.equal((await agents.STAGE_OPERATOR.post(`/api/lucky-draw/${'0'.repeat(24)}/reveal`).set('Origin', origin).send({})).status, 403);
    assert.equal((await agents.GAME_OPERATOR.get('/api/lucky-draw/state')).status, 200);
    assert.equal((await agents.GAME_OPERATOR.patch('/api/stage/experience').set('Origin', origin).send({ activeView: 'QUIZ' })).status, 403);
    assert.equal((await agents.GAME_OPERATOR.get('/api/admin/participants')).status, 403);
    assert.equal((await agents.GAME_OPERATOR.get('/api/leaderboard/stage/top10')).status, 403);
    assert.equal((await agents.STAGE_OPERATOR.get('/api/stage/lucky-draw/state')).status, 200);
  });
});
