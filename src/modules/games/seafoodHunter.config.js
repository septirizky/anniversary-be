export const SEAFOOD_HUNTER_CONFIG = Object.freeze({
  gameType: 'SEAFOOD_HUNTER',
  // Straight into the game (no manual calibration): the "front" direction is taken from the
  // phone's heading when motion starts; a short 3-2-1 lets the player get ready.
  calibrationSeconds: 0,
  countdownSeconds: 3,
  resultsSeconds: 20,
  durationSeconds: 60,
  targetRefreshMs: 600,
  // Targets live around the player in 360° (client maps x/y to direction), so a few more.
  targetsPerSession: 8,
  characters: Object.freeze([
    Object.freeze({ id: 'SHRIMP', name: 'Shrimp', points: 10, weight: 22 }),
    Object.freeze({ id: 'FISH', name: 'Fish', points: 15, weight: 20 }),
    Object.freeze({ id: 'SHELL', name: 'Shell', points: 20, weight: 15 }),
    Object.freeze({ id: 'CRAB', name: 'Crab', points: 25, weight: 12 }),
    Object.freeze({ id: 'LOBSTER', name: 'Lobster', points: 30, weight: 9 }),
    Object.freeze({ id: 'GOLDEN_CRAB', name: 'Golden Crab', points: 100, weight: 3 }),
    Object.freeze({ id: 'TRASH', name: 'Plastic Trash', points: -20, weight: 19 }), // the "zonk"
  ]),
});

export const SEAFOOD_CHARACTER_BY_ID = new Map(SEAFOOD_HUNTER_CONFIG.characters.map((character) => [character.id, character]));
