const test = require('node:test');
const assert = require('node:assert/strict');
const {
  KNOWN_PERMISSIONS,
  KNOWN_ROLES,
  ROLE_PERMISSION_PRESETS,
  resolveRolePermissions
} = require('../lib/role-permissions');

test('defines permission presets for every supported role', () => {
  assert.deepEqual(KNOWN_ROLES, ['worker', 'moderator', 'admin']);
  assert.deepEqual(ROLE_PERMISSION_PRESETS.worker, [
    'tasks:work',
    'credits:buy',
    'payouts:request',
    'referrals:share'
  ]);
  assert.ok(ROLE_PERMISSION_PRESETS.moderator.includes('qa:review_submissions'));
  assert.ok(ROLE_PERMISSION_PRESETS.moderator.includes('tasks:priority_batches'));
  assert.ok(!ROLE_PERMISSION_PRESETS.moderator.includes('admin:manage_users'));
  assert.deepEqual(ROLE_PERMISSION_PRESETS.admin, KNOWN_PERMISSIONS);
});

test('role changes apply the new preset and retain explicit permission edits', () => {
  const permissions = resolveRolePermissions(
    ROLE_PERMISSION_PRESETS.admin,
    'admin',
    'worker',
    ['qa:review_submissions'],
    ['payouts:request']
  );

  assert.deepEqual(permissions, [
    'tasks:work',
    'credits:buy',
    'referrals:share',
    'qa:review_submissions'
  ]);
});

test('permission edits preserve a role customizations and reject invalid roles', () => {
  assert.deepEqual(
    resolveRolePermissions(['tasks:work'], 'worker', 'worker', ['credits:buy']),
    ['tasks:work', 'credits:buy']
  );
  assert.throws(
    () => resolveRolePermissions([], 'worker', 'owner'),
    /Invalid account role/
  );
});
