export function emitLeaderboardSnapshot(io, payload) {
  io?.to('leaderboard:stage').emit('leaderboard:updated', payload);
  io?.to('leaderboard:participants').emit('leaderboard:updated', payload);
}
