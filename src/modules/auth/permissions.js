export const PERMISSIONS = Object.freeze({
  STAFF_MANAGE: 'staff:manage',
  INVITATIONS_MANAGE: 'invitations:manage',
  PARTICIPANTS_VIEW: 'participants:view',
  CHECKIN_PROCESS: 'checkin:process',
  CHECKIN_REPORTS_VIEW: 'checkin:reports:view',
  CHARACTERS_MANAGE: 'characters:manage',
  QUIZ_CONTENT_MANAGE: 'quiz:content:manage',
  GAMES_OPERATE: 'games:operate',
  LEADERBOARD_VIEW: 'leaderboard:view',
  STAGE_OPERATE: 'stage:operate',
  DRAW_OPERATE: 'draw:operate',
  AUDIT_VIEW: 'audit:view',
});

const rolePermissions = Object.freeze({
  ADMIN: Object.values(PERMISSIONS),
  CHECKIN_OPERATOR: [PERMISSIONS.CHECKIN_PROCESS],
  GAME_OPERATOR: [PERMISSIONS.GAMES_OPERATE, PERMISSIONS.DRAW_OPERATE],
  STAGE_OPERATOR: [PERMISSIONS.LEADERBOARD_VIEW, PERMISSIONS.STAGE_OPERATE],
});

export function hasPermission(role, permission) {
  return rolePermissions[role]?.includes(permission) ?? false;
}

export function permissionsForRole(role) {
  return [...(rolePermissions[role] ?? [])];
}
