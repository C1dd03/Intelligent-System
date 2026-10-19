import { ForbiddenError, ValidationError } from '../common/errors';
import {
  ADMIN_ROLE_RETIRED_MESSAGE, ADMIN_SCOPE_MESSAGE, assertCanManage, grantableRoles, managedRoles, PUBLIC_USER_NO_ACCOUNT_MESSAGE,
  roleSatisfies, SUPERADMIN_CLI_ONLY_MESSAGE,
} from './account-rules';
import { ActorRole } from './users.repository';

describe('roleSatisfies (ActorGuard): exact roles, no hierarchy', () => {
  it('admits exactly the roles a route names', () => {
    expect(roleSatisfies('reviewer', ['reviewer', 'superadmin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer', 'superadmin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer'])).toBe(false);          // the super administrator never decides
    expect(roleSatisfies('admin', ['reviewer', 'superadmin'])).toBe(false); // the retired administrator role reaches nothing
    expect(roleSatisfies('admin', ['superadmin'])).toBe(false);
    expect(roleSatisfies('submitter', ['reviewer', 'superadmin'])).toBe(false);
  });
});

describe('assertCanManage (office workflow)', () => {
  const allowed: [ActorRole, ActorRole | null, ActorRole | null][] = [
    ['superadmin', null, 'reviewer'],               // a new office admin
    ['superadmin', 'reviewer', 'reviewer'],
    ['superadmin', 'admin', 'admin'],               // an old administrator account: rename, reset, deactivate
    ['superadmin', 'admin', 'reviewer'],            // ... or turn it into an office admin
    ['superadmin', 'submitter', 'submitter'],
    ['superadmin', 'submitter', 'reviewer'],
  ];
  it.each(allowed)('%s may manage %s -> %s', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).not.toThrow();
  });

  const retired: [ActorRole | null, ActorRole, string][] = [
    [null, 'submitter', PUBLIC_USER_NO_ACCOUNT_MESSAGE],
    ['reviewer', 'submitter', PUBLIC_USER_NO_ACCOUNT_MESSAGE],
    [null, 'admin', ADMIN_ROLE_RETIRED_MESSAGE],
    ['reviewer', 'admin', ADMIN_ROLE_RETIRED_MESSAGE],
  ];
  it.each(retired)('nobody gives the role %s -> %s any more: 400', (current, next, message) => {
    expect(() => assertCanManage('superadmin', current, next)).toThrow(ValidationError);
    expect(() => assertCanManage('superadmin', current, next)).toThrow(message);
  });

  const outOfReach: [ActorRole, ActorRole | null, ActorRole | null][] = [
    ['admin', null, 'reviewer'],
    ['admin', 'reviewer', 'reviewer'],
    ['reviewer', null, 'reviewer'],
    ['reviewer', 'reviewer', 'reviewer'],
    ['submitter', 'submitter', 'submitter'],
  ];
  it.each(outOfReach)('%s may not manage %s -> %s: 403', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).toThrow(ForbiddenError);
    expect(() => assertCanManage(actor, current, next)).toThrow(ADMIN_SCOPE_MESSAGE);
  });

  const cliOnly: [ActorRole, ActorRole | null, ActorRole | null][] = [
    ['superadmin', null, 'superadmin'],
    ['superadmin', 'reviewer', 'superadmin'],
    ['superadmin', 'superadmin', 'superadmin'],
    ['superadmin', 'superadmin', 'reviewer'],
    ['admin', null, 'superadmin'],
  ];
  it.each(cliOnly)('no API actor (%s) may touch a superadmin account (%s -> %s)', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).toThrow(SUPERADMIN_CLI_ONLY_MESSAGE);
  });

  it('only the super administrator manages accounts, and gives the office admin role only', () => {
    expect(managedRoles('superadmin')).toEqual(['submitter', 'reviewer', 'admin']);
    for (const role of ['admin', 'reviewer', 'submitter'] as const) expect(managedRoles(role)).toEqual([]);
    expect(grantableRoles('superadmin')).toEqual(['reviewer']);
    for (const role of ['admin', 'reviewer', 'submitter'] as const) expect(grantableRoles(role)).toEqual([]);
  });
});
