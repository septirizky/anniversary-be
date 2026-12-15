import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../shared/logger.js';

let reconnectTimer;

export async function connectDatabase() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  try {
    clearTimeout(reconnectTimer);
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
    });
    logger.info({ component: 'database', status: 'connected' }, 'MongoDB connected');
  } catch (error) {
    logger.error(
      // The reason (e.g. IP not allowed in Atlas, bad auth) without any credentials.
      { component: 'database', errorName: error.name, reason: String(error.message || '').replace(/\/\/[^@/]*@/g, '//***@').slice(0, 300) },
      'MongoDB connection failed; retrying in 5s (readiness degraded)',
    );
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => void connectDatabase(), 5000);
    reconnectTimer.unref();
  }

  return mongoose.connection;
}

export function stopDatabaseReconnect() {
  clearTimeout(reconnectTimer);
}

export function getDatabaseStatus() {
  const state = mongoose.connection.readyState;
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  return states[state] ?? 'unknown';
}
