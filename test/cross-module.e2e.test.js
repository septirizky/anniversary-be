import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

const configuredUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bdg_anniversary';
const testDatabaseName = `bdg_anniversary_e2e_${process.pid}_${randomBytes(4).toString('hex')}`;
const testUri = new URL(configuredUri);
testUri.pathname = `/${testDatabaseName}`;
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = testUri.toString();
process.env.SESSION_SECRET = randomBytes(48).toString('hex');
process.env.CLIENT_ORIGIN ||= 'http://localhost:5173';
process.env.AWS_REGION = 'us-east-1';
process.env.S3_BUCKET_NAME = `bdg-e2e-test-${process.pid}`;
process.env.AWS_ACCESS_KEY_ID = 'isolated-test-access-key';
process.env.AWS_SECRET_ACCESS_KEY = 'isolated-test-secret-key';

const mongoose = (await import('mongoose')).default;
const databaseAvailable = await mongoose.connect(testUri.toString(), { serverSelectionTimeoutMS: 1800 }).then(() => true).catch(() => false);
let request; let app; let StaffUser; let Invitation; let Participant; let Character; let CheckIn; let AuditLog; let Photo; let GameSession; let GameScoreEvent; let GameResult; let Quiz; let QuizQuestion; let QuizSession; let QuizAnswer; let QuizResult; let LeaderboardEntry; let PrizeCategory; let Prize; let Draw; let DrawEntry; let sessionStore; let setPhotoS3ClientForTests; let aws; let sharp; let staff = {}; const accountRows = []; const ids = { invitation: [], participants: [], characters: [], games: [], quizzes: [], quizQuestions: [], quizSessions: [], categories: [], prizes: [], draws: [] }; const s3Objects = new Map();

if (databaseAvailable) {
  const [supertest, appModule, staffModel, invitationModel, participantModel, characterModel, checkinModel, auditModel, photoModel, gameSessionModel, gameEventModel, gameResultModel, quizModel, quizQuestionModel, quizSessionModel, quizAnswerModel, quizResultModel, leaderboardModel, categoryModel, prizeModel, drawModel, drawEntryModel, sessions, auth, photoS3, awsModule, sharpModule] = await Promise.all([
    import('supertest'), import('../src/app.js'), import('../src/models/StaffUser.js'), import('../src/models/Invitation.js'), import('../src/models/Participant.js'), import('../src/models/Character.js'), import('../src/models/CheckIn.js'), import('../src/models/AuditLog.js'), import('../src/models/Photo.js'), import('../src/models/GameSession.js'), import('../src/models/GameScoreEvent.js'), import('../src/models/GameResult.js'), import('../src/models/Quiz.js'), import('../src/models/QuizQuestion.js'), import('../src/models/QuizSession.js'), import('../src/models/QuizAnswer.js'), import('../src/models/QuizResult.js'), import('../src/models/LeaderboardEntry.js'), import('../src/models/PrizeCategory.js'), import('../src/models/Prize.js'), import('../src/models/Draw.js'), import('../src/models/DrawEntry.js'), import('../src/config/session.js'), import('../src/modules/auth/auth.service.js'), import('../src/config/photoS3.js'), import('@aws-sdk/client-s3'), import('sharp'),
  ]);
  request = supertest.default; app = appModule.createApp(); StaffUser = staffModel.StaffUser; Invitation = invitationModel.Invitation; Participant = participantModel.Participant; Character = characterModel.Character; CheckIn = checkinModel.CheckIn; AuditLog = auditModel.AuditLog; Photo = photoModel.Photo; GameSession = gameSessionModel.GameSession; GameScoreEvent = gameEventModel.GameScoreEvent; GameResult = gameResultModel.GameResult; Quiz = quizModel.Quiz; QuizQuestion = quizQuestionModel.QuizQuestion; QuizSession = quizSessionModel.QuizSession; QuizAnswer = quizAnswerModel.QuizAnswer; QuizResult = quizResultModel.QuizResult; LeaderboardEntry = leaderboardModel.LeaderboardEntry; PrizeCategory = categoryModel.PrizeCategory; Prize = prizeModel.Prize; Draw = drawModel.Draw; DrawEntry = drawEntryModel.DrawEntry; sessionStore = sessions.sessionStore; setPhotoS3ClientForTests = photoS3.setPhotoS3ClientForTests; aws = awsModule; sharp = sharpModule.default;
  const client = new aws.S3Client({ region: 'us-east-1', credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  client.send = async (command) => {
    if (command instanceof aws.GetPublicAccessBlockCommand) return { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } };
    if (command instanceof aws.PutObjectCommand) { s3Objects.set(`${command.input.Bucket}/${command.input.Key}`, Buffer.from(command.input.Body)); return {}; }
    if (command instanceof aws.DeleteObjectCommand) { s3Objects.delete(`${command.input.Bucket}/${command.input.Key}`); return {}; }
    throw new Error(`Unexpected mocked S3 command: ${command.constructor.name}`);
  };
  setPhotoS3ClientForTests(client);
}

before(async () => {
  if (!databaseAvailable) return;
  const models = [StaffUser, Invitation, Participant, Character, CheckIn, AuditLog, Photo, GameSession, GameScoreEvent, GameResult, Quiz, QuizQuestion, QuizSession, QuizAnswer, QuizResult, LeaderboardEntry, PrizeCategory, Prize, Draw, DrawEntry];
  await Promise.all(models.map((model) => model.init()));
  const passwordHash = await (await import('../src/modules/auth/auth.service.js')).hashPassword('CrossModule-E2E-Test-Only-Password-84!');
  const roles = ['ADMIN', 'CHECKIN_OPERATOR', 'GAME_OPERATOR', 'STAGE_OPERATOR'];
  for (const role of roles) accountRows.push({ username: `e2e-${role.toLowerCase()}-${process.pid}`, displayName: `E2E ${role}`, passwordHash, role });
  const accounts = await StaffUser.insertMany(accountRows); accountRows.splice(0, accountRows.length, ...accounts);
  for (const account of accounts) {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').set('Origin', process.env.CLIENT_ORIGIN).send({ username: account.username, password: 'CrossModule-E2E-Test-Only-Password-84!' });
    assert.equal(login.status, 200);
    staff[account.role] = agent;
  }
});

after(async () => {
  if (!databaseAvailable) return;
  const drawIds = ids.draws;
  const participantIds = ids.participants;
  const gameIds = ids.games;
  const quizSessionIds = ids.quizSessions;
  await DrawEntry.deleteMany({ drawId: { $in: drawIds } });
  await Draw.deleteMany({ _id: { $in: drawIds } });
  await Prize.deleteMany({ _id: { $in: ids.prizes } });
  await PrizeCategory.deleteMany({ _id: { $in: ids.categories } });
  await LeaderboardEntry.deleteMany({ participantId: { $in: participantIds } });
  await GameScoreEvent.deleteMany({ gameSessionId: { $in: gameIds } });
  await GameResult.deleteMany({ gameSessionId: { $in: gameIds } });
  await GameSession.deleteMany({ _id: { $in: gameIds } });
  await QuizAnswer.deleteMany({ quizSessionId: { $in: quizSessionIds } });
  await QuizResult.deleteMany({ quizSessionId: { $in: quizSessionIds } });
  await QuizSession.deleteMany({ _id: { $in: quizSessionIds } });
  await QuizQuestion.deleteMany({ _id: { $in: ids.quizQuestions } });
  await Quiz.deleteMany({ _id: { $in: ids.quizzes } });
  await Photo.deleteMany({ participantId: { $in: participantIds } });
  await CheckIn.deleteMany({ participantId: { $in: participantIds } });
  await AuditLog.deleteMany({ $or: [{ actorUserId: { $in: accountRows.map((account) => account._id) } }, { entityId: { $in: [...ids.invitation, ...participantIds, ...gameIds, ...quizSessionIds, ...drawIds] } }] });
  await Participant.deleteMany({ _id: { $in: participantIds } });
  await Invitation.deleteMany({ _id: { $in: ids.invitation } });
  await Character.deleteMany({ _id: { $in: ids.characters } });
  await mongoose.connection.collection('sessions').deleteMany({ 'session.userId': { $in: accountRows.map((account) => String(account._id)) } });
  await StaffUser.deleteMany({ _id: { $in: accountRows.map((account) => account._id) } });
  await sessionStore.close();
  await mongoose.disconnect();
});

test('cross-module E2E preserves participant identity from invitation through reveal', { skip: databaseAvailable ? false : 'MongoDB unavailable; cross-module E2E requires an isolated active MongoDB test database' }, async (t) => {
  const name = `Journey Participant ${process.pid}`;
  const character = await Character.create({ code: `E2E-${process.pid}`, name: 'E2E Blue Crab', category: 'CRUSTACEAN' }); ids.characters.push(character._id);
  let invitationId; let participantId; let ticketToken; let participantToken; let gameEventSessionId; let quizId; let quizSessionId; let categoryId; let prizeId; let drawId;

  await t.test('1. Invitation → RSVP → Participant → QR Ticket', async () => {
    const created = await staff.ADMIN.post('/api/admin/invitations').set('Origin', process.env.CLIENT_ORIGIN).send({ recipientName: `E2E Invite ${process.pid}`, recipientPhone: `+62810${String(process.pid).slice(-8)}`, attendeeLimit: 2 });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    invitationId = created.body.data.invitation.id; ids.invitation.push(invitationId);
    const invitationToken = new URL(created.body.data.invitation.url).pathname.split('/').at(-1);
    const rsvp = await request(app).post(`/api/invitations/${invitationToken}/rsvp`).set('Origin', process.env.CLIENT_ORIGIN).send({ response: 'ATTENDING', attendees: [{ fullName: name, phone: '+6281234500001', characterId: String(character._id) }] });
    assert.equal(rsvp.status, 200, JSON.stringify(rsvp.body));
    const ticketUrl = rsvp.body.data.tickets[0].ticketUrl; const profileUrl = rsvp.body.data.tickets[0].profileUrl;
    ticketToken = new URL(ticketUrl).pathname.split('/').at(-1); participantToken = new URL(profileUrl).pathname.split('/').at(-1);
    const participant = await Participant.findOne({ participantCode: rsvp.body.data.tickets[0].participantCode });
    assert.ok(participant); participantId = participant._id; ids.participants.push(participantId);
    const ticket = await request(app).get(`/api/participants/tickets/${ticketToken}`);
    assert.equal(ticket.status, 200); assert.equal(ticket.body.data.participant.fullName, name);
    assert.equal(String(participant.invitationId), String(invitationId));
  });

  await t.test('2. Participant → Photo Upload', async () => {
    const image = await sharp({ create: { width: 40, height: 32, channels: 3, background: '#17a6a0' } }).jpeg().toBuffer();
    const result = await request(app).post('/api/participants/me/photo').set('Origin', process.env.CLIENT_ORIGIN).set('Authorization', `Participant ${participantToken}`).field('consentAccepted', 'true').attach('photo', image, { filename: 'participant.jpg', contentType: 'image/jpeg' });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.ok(result.body.data.photo.url.startsWith('https://'));
    const participant = await Participant.findById(participantId);
    assert.ok(participant.photoId);
    assert.equal(await Photo.countDocuments({ participantId, status: 'ACTIVE' }), 1);
  });

  await t.test('3. QR Ticket → Check-in', async () => {
    const scan = await staff.CHECKIN_OPERATOR.post('/api/checkins/scan').set('Origin', process.env.CLIENT_ORIGIN).send({ token: ticketToken });
    assert.equal(scan.status, 200); assert.equal(scan.body.data.outcome, 'READY');
    assert.equal(scan.body.data.participant.fullName, name);
    const confirmed = await staff.CHECKIN_OPERATOR.post('/api/checkins/confirm').set('Origin', process.env.CLIENT_ORIGIN).send({ token: ticketToken, idempotencyKey: randomUUID() });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const participant = await Participant.findById(participantId);
    assert.equal(participant.checkIn.status, 'CHECKED_IN');
    assert.ok(await CheckIn.exists({ participantId, result: 'SUCCESS' }));
  });

  await t.test('4. Check-in → Seafood Hunter', async () => {
    const opened = await staff.GAME_OPERATOR.post('/api/games/seafood-hunter/operator/session/open').set('Origin', process.env.CLIENT_ORIGIN);
    assert.equal(opened.status, 201, JSON.stringify(opened.body)); gameEventSessionId = opened.body.data.session.id; ids.games.push(gameEventSessionId);
    const join = await request(app).post('/api/games/seafood-hunter/sessions').set('Origin', process.env.CLIENT_ORIGIN).set('Authorization', `Participant ${participantToken}`).send({});
    assert.equal(join.status, 201, JSON.stringify(join.body));
    const playerSession = join.body.data.session; ids.games.push(playerSession.id);
    const now = new Date();
    await GameSession.updateOne({ _id: playerSession.id }, { $set: { status: 'ACTIVE', startsAt: new Date(now - 1000), endsAt: new Date(now.getTime() + 210_000), resultsEndsAt: new Date(now.getTime() + 230_000), 'targets.$[].expiresAt': new Date(now.getTime() + 210_000) } });
    const target = playerSession.targets[0];
    const captured = await request(app).post(`/api/games/seafood-hunter/sessions/${playerSession.id}/events`).set('Origin', process.env.CLIENT_ORIGIN).set('Authorization', `Participant ${participantToken}`).send({ eventId: randomUUID(), targetId: target.targetId, nonce: target.nonce, characterId: target.characterId });
    assert.equal(captured.status, 200, JSON.stringify(captured.body)); assert.equal(captured.body.data.score, captured.body.data.points);
    const closed = await staff.GAME_OPERATOR.post(`/api/games/seafood-hunter/operator/session/${gameEventSessionId}/close`).set('Origin', process.env.CLIENT_ORIGIN);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.ok(await GameResult.exists({ gameSessionId: playerSession.id, participantId, validationStatus: 'ACCEPTED' }));
  });

  await t.test('5. Check-in → Quiz Battle', async () => {
    const quiz = await staff.ADMIN.post('/api/admin/quizzes').set('Origin', process.env.CLIENT_ORIGIN).send({ title: `E2E quiz ${process.pid}`, description: 'Cross-module journey' });
    assert.equal(quiz.status, 201, JSON.stringify(quiz.body)); quizId = quiz.body.data._id; ids.quizzes.push(quizId);
    const activeQuiz = await staff.ADMIN.patch(`/api/admin/quizzes/${quizId}`).set('Origin', process.env.CLIENT_ORIGIN).send({ status: 'ACTIVE' }); assert.equal(activeQuiz.status, 200);
    const question = await staff.ADMIN.post(`/api/admin/quizzes/${quizId}/questions`).set('Origin', process.env.CLIENT_ORIGIN).send({ questionText: 'Seafood E2E question?', options: [{ key: 'A', text: 'Correct' }, { key: 'B', text: 'Incorrect' }], correctOptionKey: 'A', timeLimitSeconds: 20, points: 100, speedBonusMax: 50, displayOrder: 0, isActive: true });
    assert.equal(question.status, 201, JSON.stringify(question.body)); ids.quizQuestions.push(question.body.data._id);
    const opened = await staff.GAME_OPERATOR.post('/api/quiz/operator/sessions').set('Origin', process.env.CLIENT_ORIGIN).send({ quizId }); assert.equal(opened.status, 201, JSON.stringify(opened.body)); quizSessionId = opened.body.data._id; ids.quizSessions.push(quizSessionId);
    assert.equal((await staff.GAME_OPERATOR.post(`/api/quiz/operator/sessions/${quizSessionId}/ready`).set('Origin', process.env.CLIENT_ORIGIN)).status, 200);
    assert.equal((await staff.GAME_OPERATOR.post(`/api/quiz/operator/sessions/${quizSessionId}/start`).set('Origin', process.env.CLIENT_ORIGIN)).status, 200);
    const answer = await request(app).post(`/api/quiz/sessions/${quizSessionId}/answers`).set('Origin', process.env.CLIENT_ORIGIN).set('Authorization', `Participant ${participantToken}`).send({ eventId: randomUUID(), selectedOptionKey: 'A' });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(JSON.stringify(answer.body).includes('correctOptionKey'), false);
    assert.equal((await staff.GAME_OPERATOR.post(`/api/quiz/operator/sessions/${quizSessionId}/close-question`).set('Origin', process.env.CLIENT_ORIGIN)).status, 200);
    const finish = await staff.GAME_OPERATOR.post(`/api/quiz/operator/sessions/${quizSessionId}/next`).set('Origin', process.env.CLIENT_ORIGIN); assert.equal(finish.status, 200);
    assert.ok(await QuizResult.exists({ quizSessionId, participantId }));
  });

  await t.test('6. Game Results → Leaderboard', async () => {
    const recalculate = await staff.ADMIN.post('/api/leaderboard/recalculate').set('Origin', process.env.CLIENT_ORIGIN); assert.equal(recalculate.status, 200, JSON.stringify(recalculate.body));
    const rankings = await staff.ADMIN.get('/api/leaderboard/rankings?limit=100'); assert.equal(rankings.status, 200);
    const entry = rankings.body.data.entries.find((row) => row.participantId === String(participantId));
    assert.ok(entry); assert.equal(entry.displayName, name); assert.ok(entry.seafoodHunterScore > 0); assert.ok(entry.quizBattleScore >= 100); assert.equal(entry.totalScore, entry.seafoodHunterScore + entry.quizBattleScore);
  });

  await t.test('7. Check-in → Lucky Draw Eligibility', async () => {
    const category = await staff.ADMIN.post('/api/admin/lucky-draw/categories').set('Origin', process.env.CLIENT_ORIGIN).send({ name: `E2E category ${process.pid}`, key: `e2e-${process.pid}`, description: '', displayOrder: 1, isActive: true }); assert.equal(category.status, 201, JSON.stringify(category.body)); categoryId = category.body.data._id; ids.categories.push(categoryId);
    const prize = await staff.ADMIN.post('/api/admin/lucky-draw/prizes').set('Origin', process.env.CLIENT_ORIGIN).send({ categoryId, name: `E2E prize ${process.pid}`, description: '', quantity: 1, displayOrder: 1, isActive: true }); assert.equal(prize.status, 201, JSON.stringify(prize.body)); prizeId = prize.body.data._id; ids.prizes.push(prizeId);
    const prepared = await staff.GAME_OPERATOR.post('/api/lucky-draw/prepare').set('Origin', process.env.CLIENT_ORIGIN).send({ prizeId, idempotencyKey: `e2e-${process.pid}-${randomUUID()}` }); assert.equal(prepared.status, 201, JSON.stringify(prepared.body)); drawId = prepared.body.data.draw.id; ids.draws.push(drawId);
    assert.equal(prepared.body.data.draw.eligibleCount, 1);
    assert.equal(await (await import('../src/models/DrawEntry.js')).DrawEntry.countDocuments({ drawId, participantId }), 1);
  });

  await t.test('8. Winner Lock → Reveal', async () => {
    assert.equal((await staff.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/ready`).set('Origin', process.env.CLIENT_ORIGIN)).status, 200);
    const lock = await staff.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/lock-winner`).set('Origin', process.env.CLIENT_ORIGIN); assert.equal(lock.status, 200, JSON.stringify(lock.body));
    const hidden = await staff.STAGE_OPERATOR.get('/api/stage/lucky-draw/state'); assert.equal(hidden.status, 200); assert.equal(hidden.body.data.activeDraw.winner, null);
    const revealed = await staff.GAME_OPERATOR.post(`/api/lucky-draw/${drawId}/reveal`).set('Origin', process.env.CLIENT_ORIGIN); assert.equal(revealed.status, 200, JSON.stringify(revealed.body));
    assert.equal(revealed.body.data.winner.name, name);
    const stage = await staff.STAGE_OPERATOR.get('/api/stage/lucky-draw/state'); assert.equal(stage.body.data.activeDraw.winner.name, name);
    const persisted = await Participant.findById(participantId).populate('invitationId');
    assert.equal(persisted.fullName, name); assert.equal(persisted.invitationId.status, 'ATTENDING'); assert.equal(persisted.checkIn.status, 'CHECKED_IN');
    const forbiddenWrite = await staff.STAGE_OPERATOR.post(`/api/lucky-draw/${drawId}/reveal`).set('Origin', process.env.CLIENT_ORIGIN);
    assert.equal(forbiddenWrite.status, 403); assert.equal(JSON.stringify(forbiddenWrite.body).includes(name), false);
  });
});
