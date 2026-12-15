// Test data for rehearsing check-in scans, games and the lucky draw.
//
//   node scripts/seed-dummy-guests.js              → 300 guests (100 invitations with a +1, 100 solo)
//   node scripts/seed-dummy-guests.js --people 450 → another amount of guests
//   node scripts/seed-dummy-guests.js --cleanup    → removes every dummy guest and all their data
//
// Data seeded in dev and then cloned to production must be encrypted with production's
// link key and use production's URL, or production cannot open the links (and would
// re-issue the QR tickets). Seed with production's values for those two settings:
//   INVITATION_LINK_SECRET="$(grep -E '^INVITATION_LINK_SECRET=' .env.production | cut -d= -f2-)" \
//   PUBLIC_APP_URL=https://anniversary.bandjak.com node scripts/seed-dummy-guests.js
//
// Dummy invitations are marked by a phone number starting with "UJI-" and names ending in
// "(uji)". Guests RSVP "attending" (so they get QR tickets and a character) but are NOT
// checked in, so every ticket can be scanned. A printable QR sheet and a CSV are written to
// ../dummy-data/. Refuses to run against NODE_ENV=production unless --allow-production.
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { Character } from '../src/models/Character.js';
import { CheckIn } from '../src/models/CheckIn.js';
import { Draw } from '../src/models/Draw.js';
import { DrawEntry } from '../src/models/DrawEntry.js';
import { GameResult } from '../src/models/GameResult.js';
import { GameScoreEvent } from '../src/models/GameScoreEvent.js';
import { GameSession } from '../src/models/GameSession.js';
import { Invitation } from '../src/models/Invitation.js';
import { LeaderboardEntry } from '../src/models/LeaderboardEntry.js';
import { Participant } from '../src/models/Participant.js';
import { Photo } from '../src/models/Photo.js';
import { QuizAnswer } from '../src/models/QuizAnswer.js';
import { QuizResult } from '../src/models/QuizResult.js';
import { StaffUser } from '../src/models/StaffUser.js';
import { createInvitation, submitRsvp } from '../src/modules/invitations/invitation.service.js';

const MARKER = /^UJI-/;
const here = path.dirname(fileURLToPath(import.meta.url));
const outputDir = path.resolve(here, '../../dummy-data');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? Number(args[index + 1]) : fallback; };

const FIRST = ['Budi', 'Siti', 'Andi', 'Dewi', 'Rizky', 'Putri', 'Agus', 'Rina', 'Hendra', 'Maya', 'Fajar', 'Lestari', 'Bayu', 'Nadia', 'Joko', 'Ayu', 'Dimas', 'Sari', 'Eko', 'Intan', 'Yoga', 'Wulan', 'Arief', 'Citra', 'Bambang'];
const LAST = ['Santoso', 'Pratama', 'Wijaya', 'Saputra', 'Lestari', 'Hidayat', 'Nugroho', 'Kusuma', 'Siregar', 'Halim', 'Gunawan', 'Setiawan'];
const dummyName = (index) => `${FIRST[index % FIRST.length]} ${LAST[Math.floor(index / FIRST.length) % LAST.length]} ${String(index + 1).padStart(3, '0')} (uji)`;

async function cleanup() {
  const invitationIds = await Invitation.find({ recipientPhone: MARKER }).distinct('_id');
  const participantIds = await Participant.find({ invitationId: { $in: invitationIds } }).distinct('_id');
  const byParticipant = { participantId: { $in: participantIds } };
  const draws = await Draw.find({ winnerParticipantId: { $in: participantIds } }).distinct('_id');
  const results = {
    checkIns: (await CheckIn.deleteMany(byParticipant)).deletedCount,
    gameSessions: (await GameSession.deleteMany(byParticipant)).deletedCount,
    gameResults: (await GameResult.deleteMany(byParticipant)).deletedCount,
    gameScoreEvents: (await GameScoreEvent.deleteMany(byParticipant)).deletedCount,
    quizAnswers: (await QuizAnswer.deleteMany(byParticipant)).deletedCount,
    quizResults: (await QuizResult.deleteMany(byParticipant)).deletedCount,
    leaderboardEntries: (await LeaderboardEntry.deleteMany(byParticipant)).deletedCount,
    photos: (await Photo.deleteMany(byParticipant)).deletedCount,
    drawsWonByDummies: (await Draw.deleteMany({ _id: { $in: draws } })).deletedCount,
    drawEntries: (await DrawEntry.deleteMany({ $or: [byParticipant, { drawId: { $in: draws } }] })).deletedCount,
    charactersReleased: (await Character.updateMany({ assignedParticipantId: { $in: participantIds } }, { $set: { assignedParticipantId: null, assignedAt: null } })).modifiedCount,
    participants: (await Participant.deleteMany({ _id: { $in: participantIds } })).deletedCount,
    invitations: (await Invitation.deleteMany({ _id: { $in: invitationIds } })).deletedCount,
  };
  console.info('Dummy guests removed:', results);
  if (results.photos) console.info('Note: photo files uploaded by dummy guests stay in S3 (only their records were removed).');
}

function qrSvg(value) {
  const requireFromClient = createRequire(path.resolve(here, '../../client/package.json'));
  const React = requireFromClient('react');
  const { renderToStaticMarkup } = requireFromClient('react-dom/server');
  const { QRCodeSVG } = requireFromClient('qrcode.react');
  return renderToStaticMarkup(React.createElement(QRCodeSVG, { value, size: 132, marginSize: 1 }));
}

const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

async function writeSheets(rows) {
  await mkdir(outputDir, { recursive: true });
  const csv = ['no,nama,kode_peserta,karakter,link_undangan,link_tiket_qr,link_profil_game',
    ...rows.map((row, index) => [index + 1, row.fullName, row.participantCode, row.character, row.invitationUrl, row.ticketUrl, row.profileUrl].map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))].join('\n');
  await writeFile(path.join(outputDir, 'dummy-guests.csv'), `${csv}\n`);
  const cards = rows.map((row, index) => `<article><div class="qr">${qrSvg(row.ticketUrl)}</div><div><b>${index + 1}. ${escapeHtml(row.fullName)}</b><small>${escapeHtml(row.participantCode)} · ${escapeHtml(row.character || '—')}</small><a href="${escapeHtml(row.invitationUrl)}">Buka undangan</a> · <a href="${escapeHtml(row.profileUrl)}">Profil / game</a></div></article>`).join('\n');
  await writeFile(path.join(outputDir, 'dummy-guests.html'), `<!doctype html><meta charset="utf-8"><title>Tamu uji – QR tiket</title>
<style>body{font-family:system-ui,sans-serif;margin:16px;color:#222}h1{font-size:18px}p{font-size:13px;color:#555}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:10px}article{display:flex;gap:10px;align-items:center;border:1px solid #ddd;border-radius:8px;padding:8px;break-inside:avoid}b{display:block;font-size:13px}small{display:block;color:#666;font-size:11px;margin:2px 0 6px}a{font-size:11px}@media print{a{display:none}}</style>
<h1>Tamu uji (${rows.length} orang) – QR tiket check-in</h1><p>Data uji untuk database lokal/dev. Scan QR dengan halaman Check-in undangan. Hapus dengan: <code>node scripts/seed-dummy-guests.js --cleanup</code></p>
<main>${cards}</main>`);
}

async function seed(people) {
  const actor = await StaffUser.findOne({ role: 'ADMIN', isActive: true, kind: { $ne: 'DESK' } }).select('_id');
  if (!actor) throw new Error('No active ADMIN staff user found (run npm run bootstrap:admin first).');
  const already = await Invitation.countDocuments({ recipientPhone: MARKER });
  if (already) throw new Error(`${already} dummy invitations already exist. Run with --cleanup first.`);
  const freeCharacters = await Character.countDocuments({ isEnabled: true, assignedParticipantId: null });
  const pairs = Math.floor(people / 3);
  const invitations = people - pairs; // pairs with a +1, the rest solo
  if (freeCharacters < invitations) console.warn(`Warning: only ${freeCharacters} free characters for ${invitations} invitations; run npm run seed:characters first.`);

  const rows = [];
  let done = 0;
  const jobs = Array.from({ length: invitations }, (_, index) => index);
  async function worker() {
    while (jobs.length) {
      const index = jobs.shift();
      const withCompanion = index < pairs;
      const name = dummyName(index);
      const { token, url } = await createInvitation({ recipientName: name, recipientPhone: `UJI-${String(index + 1).padStart(4, '0')}`, attendeeLimit: withCompanion ? 2 : 1 }, actor, 'seed-dummy-guests');
      const attendees = withCompanion ? [{ fullName: name }, { fullName: `${name} +1` }] : [{ fullName: name }];
      const rsvp = await submitRsvp(token, { response: 'ATTENDING', attendees }, 'seed-dummy-guests');
      rsvp.tickets.forEach((ticket, attendee) => rows.push({ sortKey: index * 2 + attendee, fullName: ticket.fullName, participantCode: ticket.participantCode, character: ticket.character?.name || '', invitationUrl: url, ticketUrl: ticket.ticketUrl, profileUrl: ticket.profileUrl }));
      done += 1;
      if (done % 25 === 0) console.info(`  ${done}/${invitations} invitations`);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  rows.sort((a, b) => a.sortKey - b.sortKey);
  await writeSheets(rows);
  console.info(`Created ${invitations} dummy invitations with ${rows.length} guests (RSVP attending, not checked in).`);
  console.info(`QR sheet: ${path.join(outputDir, 'dummy-guests.html')}`);
  console.info(`CSV:      ${path.join(outputDir, 'dummy-guests.csv')}`);
}

if (env.NODE_ENV === 'production' && !flag('--allow-production')) {
  console.error('Refusing to run with NODE_ENV=production. Pass --allow-production if this is really intended.');
  process.exit(1);
}
try {
  await mongoose.connect(env.MONGODB_URI);
  if (flag('--cleanup')) await cleanup();
  else await seed(Math.max(1, Math.min(2000, option('--people', 300))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { await mongoose.disconnect(); }
