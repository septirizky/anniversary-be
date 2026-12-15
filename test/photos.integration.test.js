import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_photo_test_${process.pid}`;
const testUri = new URL(configuredUri);
testUri.pathname = `/${testDatabaseName}`;
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = testUri.toString();
process.env.SESSION_SECRET = randomBytes(48).toString('hex');
process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
process.env.AWS_REGION = 'us-east-1';
process.env.S3_BUCKET_NAME = `bdg-photo-test-${process.pid}`;
process.env.AWS_S3_BUCKET = '';
process.env.AWS_ACCESS_KEY_ID = 'stage4-test-access-key';
process.env.AWS_SECRET_ACCESS_KEY = 'stage4-test-secret-key';
process.env.PHOTO_ALLOWED_MIME_TYPES = 'image/jpeg,image/png,image/webp';

let mongoose;
let databaseAvailable = false;
let request; let app; let StaffUser; let Participant; let Photo; let AuditLog; let sessionStore; let hashPassword; let setPhotoS3ClientForTests; let sharp; let S3Client; let PutObjectCommand; let DeleteObjectCommand; let GetPublicAccessBlockCommand;
let accounts = [];
const participantRecords = [];
const objectStore = new Map();
const sentCommands = [];
let putCount = 0;
let failAtPut = null;
let failNextDelete = false;
let publicBlockEnabled = true;
let fakeS3Client;
let firstAccessToken;
let secondAccessToken;
let adminAgent;
let checkinAgent;
let participantA;
let participantB;

const mongooseModule = await import('mongoose');
mongoose = mongooseModule.default;
databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1500 }).then(() => true).catch(() => false);
if (databaseAvailable) {
  const [supertestModule, appModule, staffModule, participantModule, photoModule, auditModule, authModule, sessionModule, photoS3Module, sharpModule, s3Module] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Participant.js'), import('../src/models/Photo.js'), import('../src/models/AuditLog.js'), import('../src/modules/auth/auth.service.js'), import('../src/config/session.js'), import('../src/config/photoS3.js'), import('sharp'), import('@aws-sdk/client-s3'),
  ]);
  request = supertestModule.default;
  app = appModule.createApp();
  StaffUser = staffModule.StaffUser;
  Participant = participantModule.Participant;
  Photo = photoModule.Photo;
  AuditLog = auditModule.AuditLog;
  hashPassword = authModule.hashPassword;
  sessionStore = sessionModule.sessionStore;
  setPhotoS3ClientForTests = photoS3Module.setPhotoS3ClientForTests;
  sharp = sharpModule.default;
  ({ S3Client, PutObjectCommand, DeleteObjectCommand, GetPublicAccessBlockCommand } = s3Module);
  fakeS3Client = new S3Client({ region: 'us-east-1', credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  fakeS3Client.send = async (command) => {
    sentCommands.push(command);
    if (command instanceof GetPublicAccessBlockCommand) return { PublicAccessBlockConfiguration: { BlockPublicAcls: publicBlockEnabled, IgnorePublicAcls: publicBlockEnabled, BlockPublicPolicy: publicBlockEnabled, RestrictPublicBuckets: publicBlockEnabled } };
    if (command instanceof PutObjectCommand) {
      putCount += 1;
      if (failAtPut === putCount) { failAtPut = null; throw Object.assign(new Error('mock S3 put failure'), { name: 'MockS3Failure' }); }
      objectStore.set(`${command.input.Bucket}/${command.input.Key}`, Buffer.from(command.input.Body));
      return {};
    }
    if (command instanceof DeleteObjectCommand) {
      if (failNextDelete) { failNextDelete = false; throw Object.assign(new Error('mock S3 delete failure'), { name: 'MockS3Failure' }); }
      objectStore.delete(`${command.input.Bucket}/${command.input.Key}`);
      return {};
    }
    throw new Error(`Unexpected S3 command: ${command.constructor.name}`);
  };
  setPhotoS3ClientForTests(fakeS3Client);
}

before(async () => {
  if (!databaseAvailable) return;
  const passwordHash = await hashPassword('Stage4-Photo-Test-Passphrase-92!');
  accounts = await StaffUser.insertMany([
    { username: `photo-admin-${process.pid}`, displayName: 'Photo Admin', passwordHash, role: 'ADMIN' },
    { username: `photo-checkin-${process.pid}`, displayName: 'Photo Checkin', passwordHash, role: 'CHECKIN_OPERATOR' },
  ]);
  const accessA = randomBytes(32).toString('base64url');
  const accessB = randomBytes(32).toString('base64url');
  const ticketA = randomBytes(32).toString('base64url');
  const ticketB = randomBytes(32).toString('base64url');
  const { sha256 } = await import('../src/modules/invitations/invitation.service.js');
  [participantA, participantB] = await Participant.insertMany([
    { participantCode: `PHOTO-A-${process.pid}`, invitationId: new mongoose.Types.ObjectId(), attendeeIndex: 0, fullName: 'Photo Participant A', phone: '+6281112345001', characterId: new mongoose.Types.ObjectId(), ticketTokenHash: sha256(ticketA), participantAccessTokenHash: sha256(accessA) },
    { participantCode: `PHOTO-B-${process.pid}`, invitationId: new mongoose.Types.ObjectId(), attendeeIndex: 0, fullName: 'Photo Participant B', phone: '+6281112345002', characterId: new mongoose.Types.ObjectId(), ticketTokenHash: sha256(ticketB), participantAccessTokenHash: sha256(accessB) },
  ]);
  participantRecords.push(participantA._id, participantB._id);
  firstAccessToken = accessA;
  secondAccessToken = accessB;
  adminAgent = await login('ADMIN');
  checkinAgent = await login('CHECKIN_OPERATOR');
});

after(async () => {
  if (!databaseAvailable) return;
  await Photo.deleteMany({ participantId: { $in: participantRecords } });
  await Participant.deleteMany({ _id: { $in: participantRecords } });
  await AuditLog.deleteMany({ actorUserId: { $in: accounts.map((user) => user._id) } });
  await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accounts.map((user) => String(user._id)) } });
  await StaffUser.deleteMany({ _id: { $in: accounts.map((user) => user._id) } });
  await sessionStore.close();
  await mongoose.disconnect();
});

async function login(role) {
  const user = accounts.find((item) => item.role === role);
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').set('Origin', process.env.CLIENT_ORIGIN).send({ username: user.username, password: 'Stage4-Photo-Test-Passphrase-92!' });
  assert.equal(response.status, 200);
  return agent;
}

function uploadPhoto(token, buffer, mimeType, filename = 'original-user-filename.jpg', consent = true) {
  let call = request(app).post('/api/participants/me/photo').set('Origin', process.env.CLIENT_ORIGIN).set('Authorization', `Participant ${token}`);
  if (consent !== null) call = call.field('consentAccepted', consent ? 'true' : 'false');
  return call.attach('photo', buffer, { filename, contentType: mimeType });
}

async function jpeg(color = '#df775d') {
  return sharp({ create: { width: 32, height: 24, channels: 3, background: color } }).jpeg().toBuffer();
}
async function png(color = '#4dc0b5') {
  return sharp({ create: { width: 28, height: 20, channels: 3, background: color } }).png().toBuffer();
}

test('private participant photo upload, consent, replacement, S3 access, authorization, and failure safety', { skip: databaseAvailable ? false : 'MongoDB unavailable; photo integration tests require MongoDB; S3 itself is mocked' }, async (t) => {
  await t.test('requires participant credential and explicit consent', async () => {
    const image = await jpeg();
    assert.equal((await request(app).get('/api/participants/me')).status, 401);
    const withoutConsent = await uploadPhoto(firstAccessToken, image, 'image/jpeg', 'family-photo.jpg', false);
    assert.equal(withoutConsent.status, 400);
    assert.equal(withoutConsent.body.error.code, 'PHOTO_CONSENT_REQUIRED');
    assert.equal(sentCommands.length, 0);
    const wrongMime = await uploadPhoto(firstAccessToken, image, 'image/png');
    assert.equal(wrongMime.status, 415);
    assert.equal(wrongMime.body.error.code, 'PHOTO_SIGNATURE_MISMATCH');
    const unsupported = await uploadPhoto(firstAccessToken, Buffer.from('GIF89a not an image'), 'image/gif', 'unsupported.gif');
    assert.equal(unsupported.status, 415);
    assert.equal(unsupported.body.error.code, 'PHOTO_INVALID_TYPE');
    const oversized = await uploadPhoto(firstAccessToken, Buffer.alloc(5 * 1024 * 1024 + 1), 'image/png', 'large.png');
    assert.equal(oversized.status, 413);
    assert.equal(oversized.body.error.code, 'PHOTO_TOO_LARGE');
    assert.equal(sentCommands.length, 0);
  });

  await t.test('refuses buckets without complete public-access blocking', async () => {
    publicBlockEnabled = false;
    const response = await uploadPhoto(firstAccessToken, await jpeg(), 'image/jpeg', 'private-check.jpg');
    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'PHOTO_BUCKET_NOT_PRIVATE');
    assert.equal(sentCommands.some((command) => command instanceof PutObjectCommand), false);
    assert.equal(await Photo.countDocuments({ participantId: participantA._id }), 0);
    publicBlockEnabled = true;
  });

  await t.test('stores a valid image and private thumbnail with metadata only, and grants authorized short-lived access', async () => {
    const response = await uploadPhoto(firstAccessToken, await jpeg(), 'image/jpeg', 'my-real-name.jpg');
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const photoId = response.body.data.photo.id;
    const photo = await Photo.findById(photoId).select('+bucket +objectKey +thumbnailObjectKey').lean();
    assert.equal(photo.status, 'ACTIVE');
    assert.equal(photo.contentType, 'image/jpeg');
    assert.equal(photo.consentAcceptedAt instanceof Date, true);
    assert.match(photo.objectKey, /^participant-photos\/[a-f0-9]{64}\/image$/);
    assert.equal(photo.objectKey.includes('my-real-name'), false);
    assert.equal(Object.hasOwn(photo, 'buffer'), false);
    assert.equal(Object.hasOwn(photo, 'data'), false);
    assert.equal(objectStore.size, 2);
    assert.equal(sentCommands.filter((command) => command instanceof PutObjectCommand).every((command) => command.input.ACL === undefined), true);
    const signed = new URL(response.body.data.photo.url);
    assert.equal(signed.protocol, 'https:');
    assert.equal(signed.searchParams.get('X-Amz-Expires'), '300');
    assert.equal(response.body.data.photo.url.includes(process.env.AWS_SECRET_ACCESS_KEY), false);
    const mine = await request(app).get('/api/participants/me').set('Authorization', `Participant ${firstAccessToken}`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.participant.id, String(participantA._id));
    assert.equal(mine.body.data.hasPhotoConsent, true);
    assert.equal(mine.body.data.photo.url.startsWith('https://'), true);
    assert.equal(mine.body.data.participant.participantAccessTokenHash, undefined);
    const ownSignedPhoto = await request(app).get('/api/participants/me/photo').set('Authorization', `Participant ${firstAccessToken}`);
    assert.equal(ownSignedPhoto.status, 200);
    assert.equal(new URL(ownSignedPhoto.body.data.photo.url).searchParams.get('X-Amz-Expires'), '300');
    const operatorDenied = await checkinAgent.get(`/api/admin/participants/${participantA._id}/photo`);
    assert.equal(operatorDenied.status, 403);
    assert.equal(operatorDenied.body.error.code, 'FORBIDDEN');
    const adminView = await adminAgent.get(`/api/admin/participants/${participantA._id}/photo`);
    assert.equal(adminView.status, 200);
    assert.equal(new URL(adminView.body.data.photo.url).searchParams.get('X-Amz-Expires'), '300');
    assert.equal((await request(app).get('/api/participants/me').set('Authorization', `Participant ${'z'.repeat(43)}`)).status, 401);
    const secondProfile = await request(app).get('/api/participants/me').set('Authorization', `Participant ${secondAccessToken}`);
    assert.equal(secondProfile.status, 200);
    assert.equal(secondProfile.body.data.participant.id, String(participantB._id));
    assert.equal(secondProfile.body.data.photo, null);
  });

  await t.test('replacement switches MongoDB only after new S3 objects exist and then deletes old objects', async () => {
    const previousParticipant = await Participant.findById(participantA._id);
    const previousPhotoId = previousParticipant.photoId;
    const previous = await Photo.findById(previousPhotoId).select('+bucket +objectKey +thumbnailObjectKey').lean();
    const response = await uploadPhoto(firstAccessToken, await png(), 'image/png', 'second-photo.png');
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const currentParticipant = await Participant.findById(participantA._id);
    assert.notEqual(String(currentParticipant.photoId), String(previousPhotoId));
    assert.equal(await Photo.countDocuments({ participantId: participantA._id, status: 'ACTIVE' }), 1);
    assert.equal((await Photo.findById(previousPhotoId)).status, 'DELETED');
    assert.equal(objectStore.has(`${previous.bucket}/${previous.objectKey}`), false);
    assert.equal(objectStore.has(`${previous.bucket}/${previous.thumbnailObjectKey}`), false);
    assert.equal(objectStore.size, 2);
  });

  await t.test('S3 failure leaves the previously valid photo active and cleanup is retried safely', async () => {
    const participantBefore = await Participant.findById(participantA._id);
    const oldPhotoId = participantBefore.photoId;
    const oldPhoto = await Photo.findById(oldPhotoId).select('+bucket +objectKey +thumbnailObjectKey').lean();
    failAtPut = putCount + 2;
    const failed = await uploadPhoto(firstAccessToken, await jpeg('#5541ae'), 'image/jpeg', 'new-image.jpg');
    assert.equal(failed.status, 502);
    assert.equal(failed.body.error.code, 'PHOTO_UPLOAD_FAILED');
    assert.equal(JSON.stringify(failed.body).includes(process.env.AWS_SECRET_ACCESS_KEY), false);
    const afterFailure = await Participant.findById(participantA._id);
    assert.equal(String(afterFailure.photoId), String(oldPhotoId));
    assert.equal((await Photo.findById(oldPhotoId)).status, 'ACTIVE');
    assert.equal(objectStore.has(`${oldPhoto.bucket}/${oldPhoto.objectKey}`), true);
    assert.equal(objectStore.has(`${oldPhoto.bucket}/${oldPhoto.thumbnailObjectKey}`), true);
    assert.equal(await Photo.countDocuments({ participantId: participantA._id, status: 'ACTIVE' }), 1);
  });

  await t.test('participant can delete their own photo and failed old-object deletion remains queued', async () => {
    const active = await Participant.findById(participantA._id).then((item) => Photo.findById(item.photoId).select('+bucket +objectKey +thumbnailObjectKey'));
    failNextDelete = true;
    const removed = await request(app).delete('/api/participants/me/photo').set('Origin', process.env.CLIENT_ORIGIN).set('Authorization', `Participant ${firstAccessToken}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.data.cleanupPending, true);
    assert.equal((await Participant.findById(participantA._id)).photoId, null);
    assert.equal((await Photo.findById(active._id)).status, 'DELETE_PENDING');
    const { retryPhotoCleanupBatch } = await import('../src/modules/photos/photo.service.js');
    await retryPhotoCleanupBatch();
    assert.equal((await Photo.findById(active._id)).status, 'DELETED');
    assert.equal(objectStore.size, 0);
  });
});
