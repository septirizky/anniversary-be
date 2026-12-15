import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testUri = new URL(configuredUri); testUri.pathname = `/bdg_anniversary_stage10_test_${process.pid}`;
process.env.NODE_ENV = 'test'; process.env.MONGODB_URI = testUri.toString(); process.env.SESSION_SECRET = randomBytes(48).toString('hex'); process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN; const password = 'Stage10-Integration-Passphrase-47!';
const mongoose = (await import('mongoose')).default;
const databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
let app; let request; let StaffUser; let Invitation; let Participant; let Character; let PrizeCategory; let Prize; let Draw; let DrawEntry; let AuditLog; let sessionStore; let agents = {}; let accounts = []; let invitations = []; let participants = []; let characters = []; let categories = []; let prizes = [];
let firstWinnerId;
if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, invitationModule, participantModule, characterModule, categoryModule, prizeModule, drawModule, entryModule, auditModule, sessionModule, authModule] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/PrizeCategory.js'), import('../src/models/Prize.js'), import('../src/models/Draw.js'), import('../src/models/DrawEntry.js'), import('../src/models/AuditLog.js'), import('../src/config/session.js'), import('../src/modules/auth/auth.service.js'),
  ]);
  request = supertestModule.default; app = appModule.createApp(); StaffUser = staffModule.StaffUser; Invitation = invitationModule.Invitation; Participant = participantModule.Participant; Character = characterModule.Character; PrizeCategory = categoryModule.PrizeCategory; Prize = prizeModule.Prize; Draw = drawModule.Draw; DrawEntry = entryModule.DrawEntry; AuditLog = auditModule.AuditLog; sessionStore = sessionModule.sessionStore;
  const passwordHash = await authModule.hashPassword(password);
  accounts = await StaffUser.insertMany(['ADMIN', 'GAME_OPERATOR', 'STAGE_OPERATOR', 'CHECKIN_OPERATOR'].map((role) => ({ username: `stage10-${role.toLowerCase()}-${process.pid}`, displayName: `Stage 10 ${role}`, passwordHash, role })));
  const roles = ['ADMIN', 'GAME_OPERATOR', 'STAGE_OPERATOR', 'CHECKIN_OPERATOR'];
  for (let i = 0; i < roles.length; i += 1) { const agent = request.agent(app); const login = await agent.post('/api/auth/login').set('Origin', origin).send({ username: accounts[i].username, password }); assert.equal(login.status, 200); agents[roles[i]] = agent; }
  invitations = await Invitation.insertMany([0, 1, 2, 3].map((i) => ({ tokenHash: randomBytes(32).toString('hex'), invitationCode: `ST10${process.pid}${i}`, recipientName: 'Stage Ten', recipientPhone: `+6281000010${process.pid}${i}`, status: i === 3 ? 'DECLINED' : 'ATTENDING', registeredParticipantCount: 1 })));
  characters = await Character.insertMany([0, 1, 2, 3].map((i) => ({ code: `ST10-${process.pid}-${i}`, name: `Stage10 Seafood ${i}`, category: 'FISH' })));
  participants = await Participant.insertMany(invitations.map((row, i) => ({ participantCode: `ST10-${process.pid}-${i}`, invitationId: row._id, attendeeIndex: 0, fullName: `Draw Guest ${i}`, phone: '+628123456789', outlet: `Outlet ${i}`, characterId: characters[i]._id, ticketTokenHash: randomBytes(32).toString('hex'), participantAccessTokenHash: randomBytes(32).toString('hex'), ...(i < 2 ? { checkIn: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: accounts[0]._id } } : {}) })));
  categories = await PrizeCategory.create([{ name: `Test Category ${process.pid}`, key: `stage10-${process.pid}`, createdBy: accounts[0]._id }]);
  prizes = await Prize.create([0, 1].map((i) => ({ categoryId: categories[0]._id, name: `Test Prize ${i} ${process.pid}`, quantity: 1, createdBy: accounts[0]._id })));
}
before(async () => { if (databaseAvailable) await Promise.all([StaffUser, Invitation, Participant, Character, PrizeCategory, Prize, Draw, DrawEntry, AuditLog].map((model) => model.init())); });
after(async () => { if (!databaseAvailable) return; await DrawEntry.deleteMany({ drawId: { $in: await Draw.find({ createdBy: { $in: accounts.map((x) => x._id) } }).distinct('_id') } }); await Draw.deleteMany({ createdBy: { $in: accounts.map((x) => x._id) } }); await AuditLog.deleteMany({ actorUserId: { $in: accounts.map((x) => x._id) }, entityType: 'lucky_draw' }); await Prize.deleteMany({ _id: { $in: prizes.map((x) => x._id) } }); await PrizeCategory.deleteMany({ _id: { $in: categories.map((x) => x._id) } }); await Participant.deleteMany({ _id: { $in: participants.map((x) => x._id) } }); await Invitation.deleteMany({ _id: { $in: invitations.map((x) => x._id) } }); await Character.deleteMany({ _id: { $in: characters.map((x) => x._id) } }); await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((x) => String(x._id)) } }); await StaffUser.deleteMany({ _id: { $in: accounts.map((x) => x._id) } }); await sessionStore.close(); await mongoose.disconnect(); });

test('lucky draw eligibility snapshot, secure lock/reveal, RBAC, idempotency, concurrent draws and audit', { skip: databaseAvailable ? false : 'MongoDB unavailable; Stage 10 integration tests require active MongoDB' }, async (t) => {
  await t.test('only Admin manages prizes; eligible pool requires attending RSVP and check-in, with no score dependency', async () => {
    assert.equal((await agents.GAME_OPERATOR.get('/api/admin/lucky-draw/prizes')).status, 403);
    assert.equal((await agents.CHECKIN_OPERATOR.get('/api/lucky-draw/state')).status, 403);
    assert.equal((await agents.STAGE_OPERATOR.get('/api/lucky-draw/state')).status, 403);
    const state = await agents.GAME_OPERATOR.get('/api/lucky-draw/state'); assert.equal(state.status, 200);
    const prepared = await agents.GAME_OPERATOR.post('/api/lucky-draw/prepare').set('Origin', origin).send({ prizeId: String(prizes[0]._id), idempotencyKey: `prepare-stage10-${process.pid}-one` });
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    assert.equal(prepared.body.data.draw.eligibleCount, 2);
    assert.equal(await DrawEntry.countDocuments({ drawId: prepared.body.data.draw.id }), 2);
    const retry = await agents.GAME_OPERATOR.post('/api/lucky-draw/prepare').set('Origin', origin).send({ prizeId: String(prizes[0]._id), idempotencyKey: `prepare-stage10-${process.pid}-one` });
    assert.equal(retry.status, 201); assert.equal(retry.body.data.draw.id, prepared.body.data.draw.id);
  });
  await t.test('winner is selected and locked by server; identity is hidden until reveal; duplicate lock/reveal is idempotent', async () => {
    const drawId = (await agents.GAME_OPERATOR.get('/api/lucky-draw/state')).body.data.activeDraw.id;
    await agents.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/ready`).set('Origin', origin).send({});
    const [first, concurrent] = await Promise.all([agents.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/lock-winner`).set('Origin', origin).send({}), agents.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/lock-winner`).set('Origin', origin).send({})]);
    assert.ok([200, 409].includes(first.status)); assert.ok([200, 409].includes(concurrent.status));
    const locked = await agents.GAME_OPERATOR.get(`/api/lucky-draw/${drawId}`); assert.equal(locked.status, 200); assert.equal(locked.body.data.status, 'WINNER_LOCKED'); assert.equal(locked.body.data.winner, null); assert.equal('winnerParticipantId' in locked.body.data, false);
    const stageBefore = await agents.STAGE_OPERATOR.get('/api/stage/lucky-draw/state'); assert.equal(stageBefore.body.data.activeDraw.winner, null);
    firstWinnerId = (await Draw.findById(drawId).select('+winnerParticipantId')).winnerParticipantId.toString();
    const revealed = await agents.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/reveal`).set('Origin', origin).send({}); assert.equal(revealed.status, 200); assert.ok(revealed.body.data.winner?.name);
    const auditCount = await AuditLog.countDocuments({ entityId: drawId, action: 'DRAW_WINNER_REVEALED' });
    const retry = await agents.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/reveal`).set('Origin', origin).send({}); assert.equal(retry.status, 200); assert.equal(await AuditLog.countDocuments({ entityId: drawId, action: 'DRAW_WINNER_REVEALED' }), auditCount);
    const complete = await agents.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/complete`).set('Origin', origin).send({}); assert.equal(complete.status, 200); assert.equal(complete.body.data.status, 'COMPLETED');
  });
  await t.test('parallel prize draws cannot award the same winner and audit records lock/reveal transitions', async () => {
    const create = async (prize) => agents.GAME_OPERATOR.post('/api/lucky-draw/prepare').set('Origin', origin).send({ prizeId: String(prize._id), idempotencyKey: `prepare-stage10-${process.pid}-${prize._id}` });
    const prepared = await create(prizes[1]); assert.equal(prepared.status, 201); const id = prepared.body.data.draw.id;
    await agents.GAME_OPERATOR.post(`/api/lucky-draw/${id}/ready`).set('Origin', origin).send({});
    const [a, b] = await Promise.all([agents.GAME_OPERATOR.post(`/api/lucky-draw/${id}/lock-winner`).set('Origin', origin).send({}), agents.GAME_OPERATOR.post(`/api/lucky-draw/${id}/lock-winner`).set('Origin', origin).send({})]);
    assert.ok([200, 409].includes(a.status)); assert.ok([200, 409].includes(b.status));
    const current = await Draw.findById(id).select('+winnerParticipantId'); assert.notEqual(current.winnerParticipantId.toString(), firstWinnerId);
    assert.ok(await AuditLog.countDocuments({ entityId: id, action: 'DRAW_PREPARED' })); assert.ok(await AuditLog.countDocuments({ entityId: id, action: 'DRAW_WINNER_LOCKED' }));
    assert.equal((await agents.STAGE_OPERATOR.get('/api/stage/lucky-draw/state')).status, 200);
  });
});
