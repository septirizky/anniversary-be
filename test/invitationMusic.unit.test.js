import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.NODE_ENV ||= 'test';
const { detectAudio, titleFrom } = await import('../src/modules/eventMedia/invitationMusic.service.js');

test('detects MP3 (ID3 tag and bare frame) and M4A by content', () => {
  assert.equal(detectAudio(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(20)])).contentType, 'audio/mpeg');
  assert.equal(detectAudio(Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(20)])).contentType, 'audio/mpeg');
  assert.equal(detectAudio(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(20)])).contentType, 'audio/mp4');
});

test('rejects non-audio files', () => {
  assert.equal(detectAudio(Buffer.from('<html><body>not a song</body></html>')), null);
  assert.equal(detectAudio(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), null);
  assert.equal(detectAudio(Buffer.alloc(4)), null);
});

test('builds a clean title from the uploaded file name', () => {
  assert.equal(titleFrom('Celebration_Theme.mp3'), 'Celebration Theme');
  assert.equal(titleFrom(Buffer.from('Lagu Ulang Tahun – 25.m4a', 'utf8').toString('latin1')), 'Lagu Ulang Tahun – 25');
  assert.equal(titleFrom('.mp3'), 'Musik undangan');
});
