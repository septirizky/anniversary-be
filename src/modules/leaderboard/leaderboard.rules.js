export function rankLeaderboard(entries) {
  return [...entries]
    .sort((a, b) => b.totalScore - a.totalScore || b.quizBattleScore - a.quizBattleScore || new Date(a.achievedAt) - new Date(b.achievedAt) || String(a.participantId).localeCompare(String(b.participantId)))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}
