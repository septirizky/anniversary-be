import 'dotenv/config';
import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const commaSeparatedValues = (defaultValue) =>
  z
    .string()
    .default(defaultValue)
    .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean));

const httpOrigin = z
  .string()
  .url()
  .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol), 'must use http or https')
  .transform((value) => new URL(value).origin);

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: httpOrigin.default('http://localhost:5173'),
  TRUST_PROXY: booleanFromEnv,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/bdg_anniversary'),
  SESSION_SECRET: z.string().default(''),
  INVITATION_LINK_SECRET: z.string().default(''),
  SESSION_NAME: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/).default('bdg.sid'),
  SESSION_MAX_AGE_MS: z.coerce.number().int().positive().default(28_800_000),
  AWS_REGION: z.string().default(''),
  AWS_S3_BUCKET: z.string().default(''),
  S3_BUCKET_NAME: z.string().default(''),
  PHOTO_GET_URL_EXPIRES_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  AWS_ACCESS_KEY_ID: z.string().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().default(''),
  AWS_DOMAIN: z.string().default(''),
  S3_ENDPOINT: z.string().default(''),
  PHOTO_BUCKET_ALLOW_PUBLIC: booleanFromEnv,
  PHOTO_MAX_SIZE_BYTES: z.coerce.number().int().positive().default(5_242_880),
  PHOTO_ALLOWED_MIME_TYPES: commaSeparatedValues('image/jpeg,image/png,image/webp'),
  PUBLIC_APP_URL: z.string().url().default('http://localhost:5173'),
});

const parsedEnvironment = environmentSchema.safeParse(process.env);

if (!parsedEnvironment.success) {
  const details = parsedEnvironment.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

if (parsedEnvironment.data.NODE_ENV === 'production' && parsedEnvironment.data.SESSION_SECRET.length < 32) {
  throw new Error('Invalid environment configuration:\nSESSION_SECRET: must contain at least 32 characters in production');
}

const resolvedEnvironment = {
  ...parsedEnvironment.data,
  S3_BUCKET_NAME: parsedEnvironment.data.S3_BUCKET_NAME || parsedEnvironment.data.AWS_S3_BUCKET,
};

export const env = Object.freeze(resolvedEnvironment);
