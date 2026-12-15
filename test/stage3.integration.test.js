import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_stage3_test_${process.pid}`;
const testUri = new URL(configuredUri);
testUri.pathname = `/${testDatabaseName}`;
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = testUri.toString();
process.env.SESSION_SECRET = randomBytes(48).toString('hex');
process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
const origin = process.env.CLIENT_ORIGIN;
const password = 'Stage3-Integration-Passphrase-91!';
let app; let request; let mongoose; let StaffUser; let Invitation; let Participant; let Character; let AuditLog; let sessionStore; let hashPassword;
let databaseAvailable = false;
let accounts = [];
const inviteIds = [];
const participantIds = [];
const characterIds = [];
const auditIds = [];
let primaryInvite;
let acceptedInvite;
let contestedCharacterId;

const mongooseModule = await import('mongoose');
mongoose = mongooseModule.default;
databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, invitationModule, participantModule, characterModule, auditModule, authModule, sessionModule] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/AuditLog.js'), import('../src/modules/auth/auth.service.js'), import('../src/config/session.js'),
  ]);
  request = supertestModule.default; app = appModule.createApp(); StaffUser = staffModule.StaffUser; Invitation = invitationModule.Invitation; Participant = participantModule.Participant; Character = characterModule.Character; AuditLog = auditModule.AuditLog; hashPassword = authModule.hashPassword; sessionStore = sessionModule.sessionStore;
}

before(async () => {
  if (!databaseAvailable) return;
  const passwordHash = await hashPassword(password);
  accounts = await StaffUser.insertMany([
    { username: `stage3-admin-${process.pid}`, displayName: 'Stage3 Admin', passwordHash, role: 'ADMIN' },
    { username: `stage3-checkin-${process.pid}`, displayName: 'Stage3 Checkin', passwordHash, role: 'CHECKIN_OPERATOR' },
    { username: `stage3-game-${process.pid}`, displayName: 'Stage3 Game', passwordHash, role: 'GAME_OPERATOR' },
    { username: `stage3-stage-${process.pid}`, displayName: 'Stage3 Stage', passwordHash, role: 'STAGE_OPERATOR' },
  ]);
  const createdCharacters = await Character.insertMany([
    { code: `TEST-${process.pid}-A`, name: 'Test Manta A', category: 'FISH' },
    { code: `TEST-${process.pid}-B`, name: 'Test Manta B', category: 'FISH' },
    { code: `TEST-${process.pid}-C`, name: 'Test Manta C', category: 'FISH' },
  ]);
  characterIds.push(...createdCharacters.map((item) => item._id));
});

after(async () => {
  if (!databaseAvailable) return;
  await Participant.deleteMany({ _id: { $in: participantIds } });
  await Invitation.deleteMany({ _id: { $in: inviteIds } });
  await Character.deleteMany({ _id: { $in: characterIds } });
  await AuditLog.deleteMany({ $or: [{ actorUserId: { $in: accounts.map((item) => item._id) } }, { entityId: { $in: [...inviteIds, ...participantIds] } }] });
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

async function createInvite(agent, recipientName) {
  const response = await agent.post('/api/admin/invitations').set('Origin', origin).send({ recipientName, recipientPhone: '+6281234567890', attendeeLimit: 2 });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  inviteIds.push(response.body.data.invitation.id);
  return { item: response.body.data.invitation, token: new URL(response.body.data.invitation.url).pathname.split('/').at(-1) };
}

test('Stage 3 invitation, RSVP, participant, character exclusivity, tickets, and role boundaries', { skip: databaseAvailable ? false : 'MongoDB unavailable; integration tests require a MongoDB connection' }, async (t) => {
  const admin = await login('ADMIN');
  const checkin = await login('CHECKIN_OPERATOR');
  const game = await login('GAME_OPERATOR');
  const stage = await login('STAGE_OPERATOR');
  const chars = await Character.find({ _id: { $in: characterIds } }).sort({ code: 1 }).lean();

  await t.test('admin-only invitation management and public token creation', async () => {
    assert.equal((await checkin.get('/api/admin/invitations')).status, 403);
    assert.equal((await game.post('/api/admin/invitations').set('Origin', origin).send({ recipientName: 'Denied Person', recipientPhone: '+6281234567890' })).status, 403);
    assert.equal((await stage.get('/api/admin/participants')).status, 403);
    assert.equal((await checkin.get('/api/admin/participants')).status, 403);
    const created = await createInvite(admin, 'Invitation Primary');
    assert.equal(created.token.length >= 40, true);
    assert.equal(created.item.url.includes(created.item.recipientPhone), false);
    const fetched = await request(app).get(`/api/invitations/${created.token}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.data.invitation.recipientName, 'Invitation Primary');
    assert.equal(JSON.stringify(fetched.body).includes(created.token), false);
    assert.equal((await request(app).get(`/api/invitations/${'x'.repeat(50)}`)).status, 404);
    const edited = await admin.patch(`/api/admin/invitations/${created.item.id}`).set('Origin', origin).send({ recipientName: 'Invitation Updated' });
    assert.equal(edited.status, 200);
    const rotated = await admin.post(`/api/admin/invitations/${created.item.id}/rotate-link`).set('Origin', origin);
    assert.equal(rotated.status, 200);
    const nextToken = new URL(rotated.body.data.url).pathname.split('/').at(-1);
    assert.notEqual(nextToken, created.token);
    assert.equal((await request(app).get(`/api/invitations/${created.token}`)).status, 404);
    primaryInvite = { ...created, token: nextToken };
  });

  await t.test('RSVP validates capacity and persists individual participants/tickets', async () => {
    const invite = primaryInvite;
    const over = await request(app).post(`/api/invitations/${invite.token}/rsvp`).set('Origin', origin).send({ response: 'ATTENDING', attendees: [0, 1, 2].map((index) => ({ fullName: `Person ${index}`, characterId: String(chars[index % 3]._id) })) });
    assert.equal(over.status, 400);
    const accepted = await request(app).post(`/api/invitations/${invite.token}/rsvp`).set('Origin', origin).send({ response: 'ATTENDING', attendees: [
      { fullName: 'Alya Participant', phone: '+62811111111', characterId: String(chars[0]._id) },
      { fullName: 'Bima Participant', characterId: String(chars[1]._id) },
    ] });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.data.tickets.length, 2);
    const persisted = await Participant.find({ invitationId: invite.item.id }).select('+ticketTokenHash').lean();
    participantIds.push(...persisted.map((item) => item._id));
    assert.equal(persisted.length, 2);
    assert.equal(new Set(persisted.map((item) => item.ticketTokenHash)).size, 2);
    // One character per invitation, shared with the +1; the +1 keeps the name the guest typed.
    assert.deepEqual(persisted.map((item) => String(item.characterId)), [String(chars[0]._id), String(chars[0]._id)]);
    assert.equal(persisted.find((item) => item.attendeeIndex === 1).fullName, 'Bima Participant');
    assert.equal(accepted.body.data.character.id, String(chars[0]._id));
    const invitation = await Invitation.findById(invite.item.id);
    assert.equal(invitation.registeredParticipantCount, 2);
    const ticketUrl = accepted.body.data.tickets[0].ticketUrl;
    const ticketToken = new URL(ticketUrl).pathname.split('/').at(-1);
    const ticket = await request(app).get(`/api/participants/tickets/${ticketToken}`);
    assert.equal(ticket.status, 200);
    assert.equal(ticket.body.data.participant.fullName, 'Alya Participant');
    assert.equal(JSON.stringify(ticket.body).includes(ticketToken), false);
    assert.equal(JSON.stringify(ticket.body).includes('+62811111111'), false);
    const restrictedParticipants = await checkin.get('/api/checkins/search').query({ q: 'Alya Participant' });
    assert.equal(restrictedParticipants.status, 200);
    assert.equal(restrictedParticipants.body.data.participants[0].phone, undefined);
    const adminParticipants = await admin.get('/api/admin/participants').query({ search: 'Alya Participant' });
    assert.equal(adminParticipants.body.data.participants.find((item) => item.fullName === 'Alya Participant').phone, '+62811111111');
    assert.equal((await admin.post(`/api/admin/invitations/${invite.item.id}/revoke`).set('Origin', origin)).status, 409);
    acceptedInvite = invite;
    contestedCharacterId = chars[2]._id;
  });

  await t.test('an already answered RSVP is stable and character allocation is race safe', async () => {
    const repeat = await request(app).post(`/api/invitations/${acceptedInvite.token}/rsvp`).set('Origin', origin).send({ response: 'DECLINED' });
    assert.equal(repeat.status, 409);
    const secondInvite = await createInvite(admin, 'Race One');
    const thirdInvite = await createInvite(admin, 'Race Two');
    const payload = (name) => ({ response: 'ATTENDING', attendees: [{ fullName: name, characterId: String(contestedCharacterId) }] });
    const [first, second] = await Promise.all([
      request(app).post(`/api/invitations/${secondInvite.token}/rsvp`).set('Origin', origin).send(payload('Race Person One')),
      request(app).post(`/api/invitations/${thirdInvite.token}/rsvp`).set('Origin', origin).send(payload('Race Person Two')),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    const winning = first.status === 200 ? first : second;
    const winningCode = winning.body.data.tickets[0].participantCode;
    const winningParticipant = await Participant.findOne({ participantCode: winningCode });
    participantIds.push(winningParticipant._id);
    assert.equal(await Participant.countDocuments({ characterId: contestedCharacterId }), 1);
  });

  await t.test('declined RSVP records no participants and revocation blocks public access', async () => {
    const declined = await createInvite(admin, 'Declined Person');
    const response = await request(app).post(`/api/invitations/${declined.token}/rsvp`).set('Origin', origin).send({ response: 'DECLINED' });
    assert.equal(response.status, 200);
    assert.equal(await Participant.countDocuments({ invitationId: declined.item.id }), 0);
    const pending = await createInvite(admin, 'Revoke Person');
    const revoke = await admin.post(`/api/admin/invitations/${pending.item.id}/revoke`).set('Origin', origin);
    assert.equal(revoke.status, 200);
    assert.equal((await request(app).get(`/api/invitations/${pending.token}`)).status, 404);
  });
});
