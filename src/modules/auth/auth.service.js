import bcrypt from 'bcrypt';
import { AuditLog } from '../../models/AuditLog.js';

const BCRYPT_ROUNDS = 12;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('invalid-login-timing-equalization', BCRYPT_ROUNDS);

export async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash || DUMMY_PASSWORD_HASH);
}

export async function writeAudit({ actorUserId = null, action, entityType = 'staffUser', entityId = null, requestId, before, after, metadata }) {
  await AuditLog.create({ actorUserId, action, entityType, entityId, requestId, before, after, metadata });
}
