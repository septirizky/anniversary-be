import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_auth_test_${process.pid}`;
const testUri = new URL(configuredUri);
testUri.pathname = `/${testDatabaseName}`;

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = testUri.toString();
process.env.SESSION_SECRET = randomBytes(48).toString('hex');
process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';

const origin = process.env.CLIENT_ORIGIN;
const password = 'Stage2-Integration-Passphrase-91!';
let accounts;
const createdStaffIds = [];
const mongooseModule = await import('mongoose');
const mongoose = mongooseModule.default;
const databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
let request;
let app;
let StaffUser;
let AuditLog;
let hashPassword;
let sessionStore;

if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, auditModule, authModule, sessionModule] = await Promise.all([
    import('supertest'),
    import('../src/app.js'),
    import('../src/models/StaffUser.js'),
    import('../src/models/AuditLog.js'),
    import('../src/modules/auth/auth.service.js'),
    import('../src/config/session.js'),
  ]);
  request = supertestModule.default;
  app = appModule.createApp();
  StaffUser = staffModule.StaffUser;
  AuditLog = auditModule.AuditLog;
  hashPassword = authModule.hashPassword;
  sessionStore = sessionModule.sessionStore;
}

before(async () => {
  if (!databaseAvailable) return;
  const passwordHash = await hashPassword(password);
  accounts = await StaffUser.insertMany([
    { username: `administrator-${process.pid}`, displayName: 'Test Administrator', passwordHash, role: 'ADMIN' },
    { username: `checkin-${process.pid}`, displayName: 'Test Check-in', passwordHash, role: 'CHECKIN_OPERATOR' },
    { username: `game-${process.pid}`, displayName: 'Test Game', passwordHash, role: 'GAME_OPERATOR' },
    { username: `stage-${process.pid}`, displayName: 'Test Stage', passwordHash, role: 'STAGE_OPERATOR' },
  ]);
});

after(async () => {
  if (!databaseAvailable) return;
  const userIds = [...accounts.map((user) => user._id), ...createdStaffIds];
  const usernames = [...accounts.map((user) => user.username), `managed-${process.pid}`];
  await AuditLog.deleteMany({
    $or: [
      { actorUserId: { $in: userIds } },
      { 'metadata.username': { $in: usernames } },
    ],
  });
  await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: userIds.map(String) } });
  await StaffUser.deleteMany({ _id: { $in: userIds } });
  await sessionStore.close();
  await mongoose.disconnect();
});

test('staff login, active session, logout, password response safety, and role access', { skip: databaseAvailable ? false : 'MongoDB unavailable; integration tests require a MongoDB connection' }, async (t) => {
  const admin = accounts.find((user) => user.role === 'ADMIN');
  const agent = request.agent(app);

  await t.test('rejects invalid credentials with a generic response', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ username: admin.username, password: 'wrong password' });
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'INVALID_CREDENTIALS');
    assert.equal(response.body.error.message, 'Username or password is incorrect');
    assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);
  });

  await t.test('requires a same-origin state-changing request', async () => {
    const response = await request(app).post('/api/auth/login').send({ username: admin.username, password });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'ORIGIN_NOT_ALLOWED');
  });

  await t.test('creates a server-side session and returns only public staff fields', async () => {
    const response = await agent
      .post('/api/auth/login')
      .set('Cookie', `${process.env.SESSION_NAME || 'bdg.sid'}=session-fixation-test-value`)
      .set('Origin', origin)
      .send({ username: admin.username, password });
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(response.body.data.staff).sort(), ['displayName', 'id', 'role', 'username']);
    assert.match(response.headers['set-cookie'][0], /HttpOnly/i);
    assert.match(response.headers['set-cookie'][0], /SameSite=Lax/i);
    assert.equal(response.headers['set-cookie'][0].includes('session-fixation-test-value'), false);

    const sessionResponse = await agent.get('/api/auth/me');
    assert.equal(sessionResponse.status, 200);
    assert.equal(sessionResponse.body.data.staff.role, 'ADMIN');
    assert.equal(await mongoose.connection.collection('sessions').countDocuments(), 1);
    assert.equal(await AuditLog.countDocuments({ action: 'AUTH_LOGIN_SUCCEEDED' }), 1);
  });

  await t.test('enforces the admin-only staff API for every role', async () => {
    const adminAgent = request.agent(app);
    await adminAgent.post('/api/auth/login').set('Origin', origin).send({ username: admin.username, password }).expect(200);
    const adminResponse = await adminAgent.get('/api/admin/users').expect(200);
    assert.equal(adminResponse.body.data.staff.some((user) => 'passwordHash' in user), false);
    const createResponse = await adminAgent.post('/api/admin/users').set('Origin', origin).send({
      username: `managed-${process.pid}`,
      displayName: 'Managed Test User',
      password: 'Managed-Account-Password-92!',
      role: 'GAME_OPERATOR',
    }).expect(201);
    assert.equal('passwordHash' in createResponse.body.data.staff, false);
    createdStaffIds.push(new mongoose.Types.ObjectId(createResponse.body.data.staff.id));
    const updateResponse = await adminAgent.patch(`/api/admin/users/${createResponse.body.data.staff.id}`).set('Origin', origin).send({ role: 'STAGE_OPERATOR' }).expect(200);
    assert.equal(updateResponse.body.data.staff.role, 'STAGE_OPERATOR');
    assert.equal(await AuditLog.countDocuments({ action: 'STAFF_ACCESS_UPDATED' }), 1);

    for (const user of accounts.filter((account) => account.role !== 'ADMIN')) {
      const roleAgent = request.agent(app);
      await roleAgent.post('/api/auth/login').set('Origin', origin).send({ username: user.username, password }).expect(200);
      const response = await roleAgent.get('/api/admin/users').expect(403);
      assert.equal(response.body.error.code, 'FORBIDDEN');
    }
  });

  await t.test('logout invalidates the MongoDB session', async () => {
    await agent.post('/api/auth/logout').set('Origin', origin).expect(200);
    const response = await agent.get('/api/auth/me').expect(401);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
    assert.equal(await AuditLog.countDocuments({ action: 'AUTH_LOGOUT' }), 1);
  });
});
