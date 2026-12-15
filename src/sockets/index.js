import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { sessionMiddleware } from '../config/session.js';
import { StaffUser } from '../models/StaffUser.js';
import { Participant } from '../models/Participant.js';
import { sha256 } from '../modules/invitations/invitation.service.js';
import { emitLeaderboardSnapshot } from '../modules/leaderboard/leaderboard.realtime.js';
import { emitDrawUpdate } from '../modules/draws/draw.realtime.js';

let activeIo;

export function publishCheckinUpdate(payload) {
  activeIo?.to('checkin:operators').emit('participant:checked-in', payload);
}

export function publishGameUpdate(eventName, payload) {
  activeIo?.to('games:operators').emit(eventName, payload);
  activeIo?.to('games:stage').emit(eventName, payload);
}

export function publishQuizUpdate(eventName, payload) {
  activeIo?.to('quiz:operators').emit(eventName, payload);
  activeIo?.to('games:stage').emit(eventName, payload);
  activeIo?.to('quiz:participants').emit(eventName, payload);
}

export function publishQuizParticipantUpdate(participantId, eventName, payload) {
  activeIo?.to(`quiz:participant:${participantId}`).emit(eventName, payload);
}

export function publishLeaderboardUpdate(payload) {
  emitLeaderboardSnapshot(activeIo, payload);
}

export function publishDrawUpdate(eventName, payload) {
  emitDrawUpdate(activeIo, eventName, payload);
}

export function publishStageView(payload) {
  activeIo?.to('stage:operators').emit('stage:view-changed', payload);
}

export function attachSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.CLIENT_ORIGIN,
      credentials: true,
    },
  });

  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    try {
      const participantToken = socket.handshake.auth?.participantAccessToken;
      if (typeof participantToken === 'string' && /^[A-Za-z0-9_-]{40,100}$/.test(participantToken)) {
        const participant = await Participant.findOne({ participantAccessTokenHash: sha256(participantToken), status: 'ACTIVE' }).select('_id checkIn');
        if (participant?.checkIn?.status === 'CHECKED_IN') {
          socket.data.participantId = participant._id.toString();
          socket.data.principal = null;
          return next();
        }
      }
      const session = socket.request.session;
      const userId = session?.userId;
      if (!userId) {
        socket.data.principal = null;
        return next();
      }
      if (!Number.isFinite(session.createdAtMs) || Date.now() - session.createdAtMs > env.SESSION_MAX_AGE_MS) {
        return next(new Error('unauthorized'));
      }

      const user = await StaffUser.findOne({ _id: userId, isActive: true }).select('_id username displayName role');
      if (!user) {
        return next(new Error('unauthorized'));
      }

      socket.data.principal = {
        id: user._id.toString(),
        username: user.username,
        displayName: user.displayName,
        role: user.role,
      };
      return next();
    } catch (error) {
      return next(error);
    }
  });

  io.on('connection', (socket) => {
    if (['ADMIN', 'CHECKIN_OPERATOR'].includes(socket.data.principal?.role)) {
      socket.join('checkin:operators');
    }
    if (['ADMIN', 'GAME_OPERATOR'].includes(socket.data.principal?.role)) socket.join('games:operators');
    if (['ADMIN', 'GAME_OPERATOR', 'STAGE_OPERATOR'].includes(socket.data.principal?.role)) socket.join('games:stage');
    if (['ADMIN', 'STAGE_OPERATOR'].includes(socket.data.principal?.role)) socket.join('leaderboard:stage');
    if (['ADMIN', 'STAGE_OPERATOR'].includes(socket.data.principal?.role)) socket.join('stage:operators');
    if (['ADMIN', 'GAME_OPERATOR'].includes(socket.data.principal?.role)) socket.join('quiz:operators');
    if (['ADMIN', 'GAME_OPERATOR'].includes(socket.data.principal?.role)) socket.join('draw:operators');
    if (['ADMIN', 'STAGE_OPERATOR'].includes(socket.data.principal?.role)) socket.join('draw:stage');
    if (socket.data.participantId) {
      socket.join('quiz:participants');
      socket.join(`quiz:participant:${socket.data.participantId}`);
      socket.join('leaderboard:participants');
    }
    socket.on('error', () => {
      // Socket.IO handles transport errors; feature modules can add scoped
      // handlers once their authorization policies exist.
    });
  });

  activeIo = io;
  return io;
}
