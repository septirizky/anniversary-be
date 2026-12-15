import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../shared/logger.js';

// Invitation tokens are looked up by hash (tokenHash). To let staff copy/export a link
// later, the token is also kept encrypted (AES-256-GCM). The key comes from
// INVITATION_LINK_SECRET, falling back to SESSION_SECRET. If the key changes, stored links
// can no longer be decrypted (staff can still issue a new link per invitation).
const DEV_FALLBACK = 'development-only-invitation-link-key';
let cachedKey;

function key() {
  if (cachedKey) return cachedKey;
  const secret = env.INVITATION_LINK_SECRET || env.SESSION_SECRET;
  if (!secret) logger.warn('INVITATION_LINK_SECRET/SESSION_SECRET not set; using a development-only key for invitation links');
  cachedKey = Buffer.from(hkdfSync('sha256', secret || DEV_FALLBACK, 'bdg-invitation-link', 'aes-256-gcm-v1', 32));
  return cachedKey;
}

export function encryptInvitationToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptInvitationToken(stored) {
  if (!stored) return null;
  try {
    const [version, iv, tag, ciphertext] = stored.split('.');
    if (version !== 'v1') return null;
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
