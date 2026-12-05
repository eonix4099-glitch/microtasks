const DEFAULT_WORKER_PERMISSIONS = Object.freeze([
  'tasks:work',
  'credits:buy',
  'payouts:request',
  'referrals:share'
]);

const ROLE_PERMISSION_PRESETS = Object.freeze({
  worker: DEFAULT_WORKER_PERMISSIONS,
  moderator: Object.freeze([
    ...DEFAULT_WORKER_PERMISSIONS,
    'tasks:priority_batches',
    'qa:review_submissions'
  ]),
  admin: Object.freeze([
    ...DEFAULT_WORKER_PERMISSIONS,
    'tasks:priority_batches',
    'qa:review_submissions',
    'admin:manage_users',
    'admin:manage_balances'
  ])
});

const KNOWN_ROLES = Object.freeze(Object.keys(ROLE_PERMISSION_PRESETS));
const KNOWN_PERMISSIONS = Object.freeze([
  ...new Set(Object.values(ROLE_PERMISSION_PRESETS).flat())
]);

function resolveRolePermissions(currentPermissions, currentRole, nextRole, grant = [], revoke = []) {
  if (!KNOWN_ROLES.includes(nextRole)) throw new Error('Invalid account role.');

  const permissions = new Set(
    currentRole === nextRole
      ? currentPermissions || DEFAULT_WORKER_PERMISSIONS
      : ROLE_PERMISSION_PRESETS[nextRole]
  );
  grant.forEach((permission) => permissions.add(permission));
  revoke.forEach((permission) => permissions.delete(permission));
  return Array.from(permissions);
}

module.exports = {
  DEFAULT_WORKER_PERMISSIONS,
  KNOWN_PERMISSIONS,
  KNOWN_ROLES,
  ROLE_PERMISSION_PRESETS,
  resolveRolePermissions
};
