import { GetBucketAclCommand, GetBucketPolicyStatusCommand, GetPublicAccessBlockCommand, S3Client } from '@aws-sdk/client-s3';
import { AppError } from '../middleware/errorHandler.js';
import { env } from './env.js';
import { logger } from '../shared/logger.js';

function makeClient() {
  const credentials = env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
    ? { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY }
    : undefined;
  // S3-compatible providers (e.g. NEO Object Storage) need an explicit endpoint.
  const endpoint = env.S3_ENDPOINT || env.AWS_DOMAIN || undefined;
  return new S3Client({
    region: env.AWS_REGION || 'us-east-1',
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    ...(credentials ? { credentials } : {}),
  });
}

let client = makeClient();
let bucketPrivacyVerifiedUntil = 0;

export function getPhotoS3Client() { return client; }

export function setPhotoS3ClientForTests(testClient) {
  if (env.NODE_ENV !== 'test') throw new Error('S3 client replacement is only available in tests');
  client = testClient;
  bucketPrivacyVerifiedUntil = 0;
}

export function assertPhotoStorageConfigured() {
  if (!env.AWS_REGION || !env.S3_BUCKET_NAME) {
    const error = new Error('Photo storage is not configured');
    error.statusCode = 503;
    error.code = 'PHOTO_STORAGE_NOT_CONFIGURED';
    throw error;
  }
}


const PUBLIC_GRANTEES = new Set([
  'http://acs.amazonaws.com/groups/global/AllUsers',
  'http://acs.amazonaws.com/groups/global/AuthenticatedUsers',
]);
// Providers without Block Public Access (S3-compatible storage) report these.
const PUBLIC_ACCESS_BLOCK_UNSUPPORTED = new Set(['NoSuchPublicAccessBlockConfiguration', 'NotImplemented']);

// Fallback when Block Public Access is unavailable: the bucket ACL must not grant
// anything to everyone, and any bucket policy must not be public.
async function verifyPrivateByAclAndPolicy() {
  const acl = await client.send(new GetBucketAclCommand({ Bucket: env.S3_BUCKET_NAME }));
  const publicGrant = (acl.Grants || []).some((grant) => PUBLIC_GRANTEES.has(grant.Grantee?.URI));
  if (publicGrant) return false;
  try {
    const status = await client.send(new GetBucketPolicyStatusCommand({ Bucket: env.S3_BUCKET_NAME }));
    return status.PolicyStatus?.IsPublic !== true;
  } catch (error) {
    if (error.name === 'NoSuchBucketPolicy' || error.name === 'NotImplemented') return true;
    throw error;
  }
}

export async function ensurePrivatePhotoBucket() {
  assertPhotoStorageConfigured();
  if (Date.now() < bucketPrivacyVerifiedUntil) return;
  let isPrivate;
  try {
    const result = await client.send(new GetPublicAccessBlockCommand({ Bucket: env.S3_BUCKET_NAME }));
    const configuration = result.PublicAccessBlockConfiguration;
    isPrivate = Boolean(configuration && configuration.BlockPublicAcls && configuration.IgnorePublicAcls
      && configuration.BlockPublicPolicy && configuration.RestrictPublicBuckets);
  } catch (error) {
    if (!PUBLIC_ACCESS_BLOCK_UNSUPPORTED.has(error.name)) {
      throw new AppError(503, 'PHOTO_BUCKET_PRIVACY_UNVERIFIED', 'Konfigurasi akses privat bucket foto belum dapat diverifikasi');
    }
    try { isPrivate = await verifyPrivateByAclAndPolicy(); }
    catch { throw new AppError(503, 'PHOTO_BUCKET_PRIVACY_UNVERIFIED', 'Konfigurasi akses privat bucket foto belum dapat diverifikasi'); }
  }
  if (!isPrivate && env.PHOTO_BUCKET_ALLOW_PUBLIC) {
    // Explicitly accepted via PHOTO_BUCKET_ALLOW_PUBLIC: objects stay private and are served via signed URLs.
    logger.warn({ bucket: env.S3_BUCKET_NAME }, 'Photo bucket is publicly accessible; continuing because PHOTO_BUCKET_ALLOW_PUBLIC=true');
    isPrivate = true;
  }
  if (!isPrivate) throw new AppError(503, 'PHOTO_BUCKET_NOT_PRIVATE', 'Bucket foto masih dapat diakses publik. Ubah akses bucket menjadi privat (Block Public Access atau ACL private).');
  bucketPrivacyVerifiedUntil = Date.now() + 60_000;
}
