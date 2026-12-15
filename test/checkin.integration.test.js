import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_checkin_test_${process.pid}`;
const testUri = new URL(configuredUri);
testUri.pathname = `/${testDatabaseName}`;
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = testUri.toString();
process.env.SESSION_SECRET = randomBytes(48).toString('hex');
process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN;
const password = 'Stage5-Checkin-Test-Passphrase-91!';

let mongoose; let request; let app; let StaffUser; let Invitation; let Participant; let Character; let AuditLog; let CheckIn; let sessionStore; let hashPassword; let sha256;
let databaseAvailable = false;
let accounts = [];
let invitations = [];
let participants = [];
let characters = [];
let adminAgent; let operatorAgent; let gameAgent;
const rawTokens = {};

const mongooseModule = await import('mongoose');
mongoose = mongooseModule.default;
databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, invitationModule, participantModule, characterModule, auditModule, checkinModel, authModule, sessionModule, invitationService] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/AuditLog.js'), import('../src/models/CheckIn.js'), import('../src/modules/auth/auth.service.js'), import('../src/config/session.js'), import('../src/modules/invitations/invitation.service.js'),
  ]);
  request = supertestModule.default; app = appModule.createApp(); StaffUser = staffModule.StaffUser; Invitation = invitationModule.Invitation; Participant = participantModule.Participant; Character = characterModule.Character; AuditLog = auditModule.AuditLog; CheckIn = checkinModel.CheckIn; hashPassword = authModule.hashPassword; sessionStore = sessionModule.sessionStore; sha256 = invitationService.sha256;
}

before(async () => {
  if (!databaseAvailable) return;
  const passwordHash = await hashPassword(password);
  accounts = await StaffUser.insertMany([
    { username: `checkin-admin-${process.pid}`, displayName: 'Check-in Admin', passwordHash, role: 'ADMIN' },
    { username: `checkin-operator-${process.pid}`, displayName: 'Check-in Operator', passwordHash, role: 'CHECKIN_OPERATOR' },
    { username: `checkin-game-${process.pid}`, displayName: 'Check-in Game', passwordHash, role: 'GAME_OPERATOR' },
  ]);
  characters = await Character.insertMany([
    { code: `ST5-${process.pid}-A`, name: 'Blue Tang', category: 'FISH' },
    { code: `ST5-${process.pid}-B`, name: 'Red Crab', category: 'CRUSTACEAN' },
    { code: `ST5-${process.pid}-C`, name: 'Sea Turtle', category: 'OTHER' },
    { code: `ST5-${process.pid}-D`, name: 'Moon Jelly', category: 'OTHER' },
  ]);
  invitations = await Invitation.insertMany([
    { tokenHash: sha256(randomBytes(32).toString('hex')), invitationCode: `ST5A${process.pid}`, recipientName: 'Guest A', recipientPhone: '+6281111000001', status: 'ATTENDING', registeredParticipantCount: 1 },
    { tokenHash: sha256(randomBytes(32).toString('hex')), invitationCode: `ST5B${process.pid}`, recipientName: 'Guest B', recipientPhone: '+6281111000002', status: 'ATTENDING', registeredParticipantCount: 1 },
    { tokenHash: sha256(randomBytes(32).toString('hex')), invitationCode: `ST5C${process.pid}`, recipientName: 'Guest C', recipientPhone: '+6281111000003', status: 'ATTENDING', registeredParticipantCount: 1 },
    { tokenHash: sha256(randomBytes(32).toString('hex')), invitationCode: `ST5D${process.pid}`, recipientName: 'Guest D', recipientPhone: '+6281111000004', status: 'ATTENDING', registeredParticipantCount: 1 },
    { tokenHash: sha256(randomBytes(32).toString('hex')), invitationCode: `ST5E${process.pid}`, recipientName: 'Guest E', recipientPhone: '+6281111000005', status: 'DECLINED', registeredParticipantCount: 0 },
  ]);
  for (const key of ['qr', 'race', 'manual', 'cancelled', 'declined']) rawTokens[key] = randomBytes(32).toString('base64url');
  participants = await Participant.insertMany([
    { participantCode: `BDG-ST5-QR-${process.pid}`, invitationId: invitations[0]._id, attendeeIndex: 0, fullName: 'Nadia QR Guest', characterId: characters[0]._id, ticketTokenHash: sha256(rawTokens.qr), participantAccessTokenHash: sha256(randomBytes(32).toString('base64url')) },
    { participantCode: `BDG-ST5-RACE-${process.pid}`, invitationId: invitations[1]._id, attendeeIndex: 0, fullName: 'Raka Race Guest', characterId: characters[1]._id, ticketTokenHash: sha256(rawTokens.race), participantAccessTokenHash: sha256(randomBytes(32).toString('base64url')) },
    { participantCode: `BDG-ST5-MANUAL-${process.pid}`, invitationId: invitations[2]._id, attendeeIndex: 0, fullName: 'Maya Manual Guest', characterId: characters[2]._id, ticketTokenHash: sha256(rawTokens.manual), participantAccessTokenHash: sha256(randomBytes(32).toString('base64url')) },
    { participantCode: `BDG-ST5-CANCEL-${process.pid}`, invitationId: invitations[3]._id, attendeeIndex: 0, fullName: 'Candra Cancelled Guest', characterId: characters[3]._id, ticketTokenHash: sha256(rawTokens.cancelled), participantAccessTokenHash: sha256(randomBytes(32).toString('base64url')), status: 'CANCELLED' },
    { participantCode: `BDG-ST5-DECLINE-${process.pid}`, invitationId: invitations[4]._id, attendeeIndex: 0, fullName: 'Dimas Declined Guest', characterId: characters[3]._id, ticketTokenHash: sha256(rawTokens.declined), participantAccessTokenHash: sha256(randomBytes(32).toString('base64url')) },
  ]);
  adminAgent = await login('ADMIN'); operatorAgent = await login('CHECKIN_OPERATOR'); gameAgent = await login('GAME_OPERATOR');
});

after(async () => {
  if (!databaseAvailable) return;
  await CheckIn.deleteMany({ operatorId: { $in: accounts.map((item) => item._id) } });
  await Participant.deleteMany({ _id: { $in: participants.map((item) => item._id) } });
  await Invitation.deleteMany({ _id: { $in: invitations.map((item) => item._id) } });
  await Character.deleteMany({ _id: { $in: characters.map((item) => item._id) } });
  await AuditLog.deleteMany({ $or: [{ actorUserId: { $in: accounts.map((item) => item._id) } }, { entityId: { $in: participants.map((item) => item._id) } }] });
  await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((item) => String(item._id)) } });
  await StaffUser.deleteMany({ _id: { $in: accounts.map((item) => item._id) } });
  await sessionStore.close();
  await mongoose.disconnect();
});

async function login(role) {
  const user = accounts.find((item) => item.role === role);
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').set('Origin', origin).send({ username: user.username, password });
  assert.equal(response.status, 200);
  return agent;
}

function confirmQr(agent, token, idempotencyKey = randomUUID()) {
  return agent.post('/api/checkins/confirm').set('Origin', origin).send({ token, idempotencyKey });
}

test('QR check-in and manual attendance operations are secure, atomic, and auditable', { skip: databaseAvailable ? false : 'MongoDB unavailable; check-in integration tests require MongoDB transactions' }, async (t) => {
  await t.test('protects check-in APIs, restricts roles, and rejects participant IDs as QR input', async () => {
    assert.equal((await request(app).get('/api/checkins/search').query({ q: 'Nadia' })).status, 401);
    assert.equal((await gameAgent.post('/api/checkins/scan').set('Origin', origin).send({ token: rawTokens.qr })).status, 403);
    assert.equal((await gameAgent.post('/api/checkins/confirm').set('Origin', origin).send({ token: rawTokens.qr, idempotencyKey: randomUUID() })).status, 403);
    assert.equal((await operatorAgent.post('/api/checkins/scan').set('Origin', origin).send({ token: rawTokens.qr, participantId: String(participants[0]._id) })).body.error.code, 'QR_TOKEN_REQUIRED');
    assert.equal((await operatorAgent.get('/api/checkins/admin/dashboard')).status, 403);
    assert.equal((await adminAgent.get('/api/checkins/admin/dashboard')).status, 200);
    const stats = await operatorAgent.get('/api/checkins/stats'); assert.equal(stats.status, 200); assert.equal(typeof stats.body.data.stats.checkedInCount, 'number');
    assert.equal((await operatorAgent.get('/api/admin/participants')).status, 403);
  });

  await t.test('QR scan validates the hash before confirmation and never stores raw QR tokens', async () => {
    const preview = await operatorAgent.post('/api/checkins/scan').set('Origin', origin).send({ token: rawTokens.qr });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.data.outcome, 'READY');
    assert.equal(preview.body.data.participant.fullName, 'Nadia QR Guest');
    assert.equal(preview.body.data.participant.character.name, 'Blue Tang');
    assert.equal((await Participant.findById(participants[0]._id)).checkIn.status, 'NOT_CHECKED_IN');

    const invalid = await operatorAgent.post('/api/checkins/scan').set('Origin', origin).send({ token: randomBytes(32).toString('base64url') });
    assert.equal(invalid.body.data.outcome, 'INVALID_TICKET');
    const audits = await AuditLog.find({ actorUserId: accounts[1]._id }).lean();
    assert.equal(JSON.stringify(audits).includes(rawTokens.qr), false);
    assert.equal(JSON.stringify(audits).includes(rawTokens.declined), false);
    const records = await CheckIn.find({ operatorId: accounts[1]._id }).select('+requestFingerprint').lean();
    assert.equal(JSON.stringify(records).includes(rawTokens.qr), false);
    assert.equal(JSON.stringify(records).includes(rawTokens.declined), false);
  });

  await t.test('distinguishes cancelled tickets and participants whose invitation is not attending', async () => {
    const cancelled = await operatorAgent.post('/api/checkins/scan').set('Origin', origin).send({ token: rawTokens.cancelled });
    assert.equal(cancelled.body.data.outcome, 'PARTICIPANT_CANCELLED');
    const declined = await operatorAgent.post('/api/checkins/scan').set('Origin', origin).send({ token: rawTokens.declined });
    assert.equal(declined.body.data.outcome, 'RSVP_NOT_ATTENDING');
    const rejected = await confirmQr(operatorAgent, rawTokens.declined);
    assert.equal(rejected.body.data.outcome, 'RSVP_NOT_ATTENDING');
    assert.equal((await Participant.findById(participants[4]._id)).checkIn.status, 'NOT_CHECKED_IN');
  });

  await t.test('confirms a valid QR once and identifies later use with the prior check-in time', async () => {
    const idempotencyKey = randomUUID();
    const first = await confirmQr(operatorAgent, rawTokens.qr, idempotencyKey);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.outcome, 'SUCCESS');
    assert.equal(first.body.data.participant.fullName, 'Nadia QR Guest');
    assert.equal(first.body.data.checkedInAt, (await Participant.findById(participants[0]._id)).checkIn.checkedInAt.toISOString());
    assert.equal((await Participant.findById(participants[0]._id)).checkIn.checkedInBy.toString(), accounts[1]._id.toString());

    const duplicate = await confirmQr(operatorAgent, rawTokens.qr);
    assert.equal(duplicate.body.data.outcome, 'ALREADY_CHECKED_IN');
    assert.equal(duplicate.body.data.participant.fullName, 'Nadia QR Guest');
    assert.equal(duplicate.body.data.checkedInAt, first.body.data.checkedInAt);
    const replay = await confirmQr(operatorAgent, rawTokens.qr, idempotencyKey);
    assert.equal(replay.body.data.outcome, 'SUCCESS');
    assert.equal(replay.body.data.replayed, true);
    const keyReuse = await confirmQr(operatorAgent, rawTokens.race, idempotencyKey);
    assert.equal(keyReuse.status, 409);
    assert.equal(keyReuse.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
    assert.equal((await Participant.findById(participants[1]._id)).checkIn.status, 'NOT_CHECKED_IN');
    assert.equal(await CheckIn.countDocuments({ participantId: participants[0]._id, result: 'SUCCESS' }), 1);
    assert.equal(await AuditLog.countDocuments({ entityId: participants[0]._id, action: 'CHECKIN_QR_SCAN_SUCCESS' }), 1);
  });

  await t.test('two scanners racing the same QR create one successful check-in', async () => {
    const responses = await Promise.all([
      confirmQr(operatorAgent, rawTokens.race),
      confirmQr(adminAgent, rawTokens.race),
    ]);
    assert.deepEqual(responses.map((response) => response.body.data.outcome).sort(), ['ALREADY_CHECKED_IN', 'SUCCESS']);
    assert.equal(await Participant.countDocuments({ _id: participants[1]._id, 'checkIn.status': 'CHECKED_IN' }), 1);
    assert.equal(await CheckIn.countDocuments({ participantId: participants[1]._id, result: 'SUCCESS' }), 1);
    assert.equal(await CheckIn.countDocuments({ participantId: participants[1]._id }), 2);
  });

  await t.test('manual search is limited to attending participants and manual confirmation is separately audited', async () => {
    const search = await operatorAgent.get('/api/checkins/search').query({ q: 'Maya Manual' });
    assert.equal(search.status, 200);
    assert.equal(search.body.data.participants.length, 1);
    assert.equal(search.body.data.participants[0].fullName, 'Maya Manual Guest');
    assert.equal(search.body.data.participants[0].phone, undefined);
    const noDeclined = await operatorAgent.get('/api/checkins/search').query({ q: 'Dimas Declined' });
    assert.equal(noDeclined.body.data.participants.length, 0);

    const manual = await operatorAgent.post('/api/checkins/manual').set('Origin', origin).send({ participantId: String(participants[2]._id), idempotencyKey: randomUUID() });
    assert.equal(manual.status, 200, JSON.stringify(manual.body));
    assert.equal(manual.body.data.outcome, 'SUCCESS');
    const record = await CheckIn.findOne({ participantId: participants[2]._id, result: 'SUCCESS' });
    assert.equal(record.source, 'MANUAL_SEARCH');
    assert.equal(record.operatorId.toString(), accounts[1]._id.toString());
    assert.equal(await AuditLog.countDocuments({ entityId: participants[2]._id, action: 'CHECKIN_MANUAL_SEARCH_SUCCESS' }), 1);
  });

  await t.test('Admin statistics and filters use persisted attendance data', async () => {
    const dashboard = await adminAgent.get('/api/checkins/admin/dashboard');
    assert.equal(dashboard.status, 200);
    assert.deepEqual(dashboard.body.data.stats, { invitedCount: 5, attendingCount: 3, checkedInCount: 3, notCheckedInCount: 0, attendancePercentage: 100 });
    assert.equal(dashboard.body.data.participants.length, 3);
    const filtered = await adminAgent.get('/api/checkins/admin/dashboard').query({ search: 'Nadia', status: 'CHECKED_IN' });
    assert.equal(filtered.body.data.participants.length, 1);
    assert.equal(filtered.body.data.participants[0].fullName, 'Nadia QR Guest');
    const absent = await adminAgent.get('/api/checkins/admin/dashboard').query({ status: 'NOT_CHECKED_IN' });
    assert.equal(absent.body.data.participants.length, 0);
  });
});
