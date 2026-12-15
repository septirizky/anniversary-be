export function calculateQuizPoints({ correct, elapsedMs, timeLimitSeconds, basePoints = 100, speedBonusMax = 50 }) {
  if (!correct) return 0;
  const boundedElapsed = Math.max(0, Math.min(elapsedMs, timeLimitSeconds * 1000));
  const speedBonus = Math.floor(speedBonusMax * (1 - boundedElapsed / (timeLimitSeconds * 1000)));
  return basePoints + speedBonus;
}
