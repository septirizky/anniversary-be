import { randomBytes } from 'node:crypto';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { env } from './env.js';

const developmentSecret = env.SESSION_SECRET || randomBytes(48).toString('hex');

// Reuse the Mongoose connection instead of letting connect-mongo open its own: connect-mongo
// leaves a failed initial connection as an unhandled rejection, which crashed the process
// (container restart loop) whenever MongoDB was unreachable. Mongoose retries every 5s
// (database/connect.js); session reads/writes simply wait until it is connected.
const mongoClientPromise = new Promise((resolve) => {
  if (mongoose.connection.readyState === 1) resolve(mongoose.connection.getClient());
  else mongoose.connection.once('connected', () => resolve(mongoose.connection.getClient()));
});

export const sessionStore = MongoStore.create({
  clientPromise: mongoClientPromise,
  collectionName: 'sessions',
  ttl: Math.ceil(env.SESSION_MAX_AGE_MS / 1000),
  autoRemove: 'native',
});

export const sessionMiddleware = session({
  name: env.SESSION_NAME,
  secret: env.SESSION_SECRET || developmentSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: env.SESSION_MAX_AGE_MS,
    path: '/',
  },
});
