import { ForbiddenError, ValidationError } from '../common/errors';
import {
  AccountRef, ADMIN_ROLE_RETIRED_MESSAGE, ADMIN_SCOPE_MESSAGE, assertCanChangeActive, assertCanCreate, assertCanManage, DEPARTMENT_ADMIN_SCOPE_MESSAGE,
  grantableRoles, managedRoles, NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE, PUBLIC_USER_NO_ACCOUNT_MESSAGE, roleSatisfies, SUPERADMIN_CLI_ONLY_MESSAGE,
} from './account-rules';
import { ActorRole } from './users.repository';

const ROADS = 'Public Works Department';
const BINS = 'Sanitation Department';
const acc = (role: ActorRole, department_name: string | null = null): AccountRef => ({ role, department_name });

const SUPER = acc('superadmin');
const ROADS_ADMIN = acc('department_admin', ROADS);

describe('roleSatisfies (ActorGuard): exact roles, no hierarchy', () => {
  it('admits exactly the roles a route names', () => {
    expect(roleSatisfies('reviewer', ['reviewer', 'superadmin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer', 'superadmin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer'])).toBe(false);          // the super administrator never decides
    expect(roleSatisfies('admin', ['reviewer', 'superadmin'])).toBe(false); // the retired administrator role reaches nothing
    expect(roleSatisfies('admin', ['superadmin'])).toBe(false);
    expect(roleSatisfies('submitter', ['reviewer', 'superadmin'])).toBe(false);
    expect(roleSatisfies('department_admin', ['reviewer', 'superadmin'])).toBe(false); // a department admin is listed where allowed
    expect(roleSatisfies('department_admin', ['reviewer', 'department_admin'])).toBe(true);
  });
});

describe('assertCanManage: the super administrator', () => {
  const allowed: [AccountRef | null, AccountRef][] = [
    [null, acc('reviewer', ROADS)],                              // a new reviewer
    [null, acc('department_admin', ROADS)],                      // a new department admin
    [acc('reviewer', ROADS), acc('reviewer', BINS)],             // moved to another office
    [acc('reviewer', ROADS), acc('department_admin', ROADS)],    // promoted
    [acc('department_admin', ROADS), acc('reviewer', ROADS)],    // ... or back
    [acc('admin'), acc('admin')],                                // an old administrator account: rename, reset, deactivate
    [acc('admin'), acc('reviewer', ROADS)],                      // ... or turn it into office staff
    [acc('submitter'), acc('submitter')],
    [acc('submitter'), acc('department_admin', BINS)],
  ];
  it.each(allowed)('may manage %j -> %j', (current, next) => {
    expect(() => assertCanManage(SUPER, current, next)).not.toThrow();
  });

  const retired: [AccountRef | null, AccountRef, string][] = [
    [null, acc('submitter'), PUBLIC_USER_NO_ACCOUNT_MESSAGE],
    [acc('reviewer', ROADS), acc('submitter'), PUBLIC_USER_NO_ACCOUNT_MESSAGE],
    [null, acc('admin'), ADMIN_ROLE_RETIRED_MESSAGE],
    [acc('department_admin', ROADS), acc('admin'), ADMIN_ROLE_RETIRED_MESSAGE],
  ];
  it.each(retired)('nobody gives the role %j -> %j any more: 400', (current, next, message) => {
    expect(() => assertCanManage(SUPER, current, next)).toThrow(ValidationError);
    expect(() => assertCanManage(SUPER, current, next)).toThrow(message);
  });
});

describe('assertCanManage: a department admin manages the existing reviewers of their own office only, and creates nothing', () => {
  it('may rename, reset and deactivate a reviewer of the own office', () => {
    expect(() => assertCanManage(ROADS_ADMIN, acc('reviewer', ROADS), acc('reviewer', ROADS))).not.toThrow();
  });

  const creations: [string, AccountRef][] = [
    ['a reviewer for the own office', acc('reviewer', ROADS)],
    ['a reviewer for another office', acc('reviewer', BINS)],
    ['a reviewer without an office', acc('reviewer')],
    ['a new department admin', acc('department_admin', ROADS)],
  ];
  it.each(creations)('may not create %s: 403, the super administrator creates accounts', (_what, next) => {
    expect(() => assertCanManage(ROADS_ADMIN, null, next)).toThrow(ForbiddenError);
    expect(() => assertCanManage(ROADS_ADMIN, null, next)).toThrow(NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE);
  });

  const refused: [string, AccountRef | null, AccountRef][] = [
    ['another office\'s reviewer', acc('reviewer', BINS), acc('reviewer', BINS)],
    ['moving an own reviewer to another office', acc('reviewer', ROADS), acc('reviewer', BINS)],
    ['promoting an own reviewer', acc('reviewer', ROADS), acc('department_admin', ROADS)],
    ['another department admin of the same office', acc('department_admin', ROADS), acc('department_admin', ROADS)],
    ['an older reviewer without an office', acc('reviewer'), acc('reviewer')],
    ['an old administrator account', acc('admin'), acc('admin')],
    ['an old public-user account', acc('submitter'), acc('submitter')],
  ];
  it.each(refused)('may not manage %s: 403', (_what, current, next) => {
    expect(() => assertCanManage(ROADS_ADMIN, current, next)).toThrow(ForbiddenError);
    expect(() => assertCanManage(ROADS_ADMIN, current, next)).toThrow(DEPARTMENT_ADMIN_SCOPE_MESSAGE);
  });

  it('a department admin without an office manages nothing', () => {
    expect(() => assertCanManage(acc('department_admin'), acc('reviewer'), acc('reviewer'))).toThrow(DEPARTMENT_ADMIN_SCOPE_MESSAGE);
  });

  it('only the super administrator creates accounts, checked before anything else', () => {
    expect(() => assertCanCreate('superadmin')).not.toThrow();
    expect(() => assertCanCreate('department_admin')).toThrow(NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE);
    for (const role of ['reviewer', 'admin', 'submitter'] as const) expect(() => assertCanCreate(role)).toThrow(ADMIN_SCOPE_MESSAGE);
  });

  it('deactivates but never reactivates (that would add an account); the super administrator does both', () => {
    expect(() => assertCanChangeActive('department_admin', true, false)).not.toThrow();
    expect(() => assertCanChangeActive('department_admin', true, true)).not.toThrow();
    expect(() => assertCanChangeActive('department_admin', false, false)).not.toThrow();
    expect(() => assertCanChangeActive('department_admin', false, true)).toThrow(NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE);
    expect(() => assertCanChangeActive('superadmin', false, true)).not.toThrow();
    expect(() => assertCanChangeActive('superadmin', true, false)).not.toThrow();
  });
});

describe('assertCanManage: everyone else, and superadmin accounts', () => {
  const outOfReach: [AccountRef, AccountRef | null, AccountRef][] = [
    [acc('admin'), null, acc('reviewer', ROADS)],
    [acc('admin'), acc('reviewer', ROADS), acc('reviewer', ROADS)],
    [acc('reviewer', ROADS), null, acc('reviewer', ROADS)],
    [acc('reviewer', ROADS), acc('reviewer', ROADS), acc('reviewer', ROADS)],
    [acc('submitter'), acc('submitter'), acc('submitter')],
  ];
  it.each(outOfReach)('%j may not manage %j -> %j: 403', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).toThrow(ForbiddenError);
    expect(() => assertCanManage(actor, current, next)).toThrow(ADMIN_SCOPE_MESSAGE);
  });

  const cliOnly: [AccountRef, AccountRef | null, AccountRef][] = [
    [SUPER, null, acc('superadmin')],
    [SUPER, acc('reviewer', ROADS), acc('superadmin')],
    [SUPER, acc('superadmin'), acc('superadmin')],
    [SUPER, acc('superadmin'), acc('reviewer', ROADS)],
    [ROADS_ADMIN, acc('superadmin'), acc('superadmin')],
    [acc('admin'), null, acc('superadmin')],
  ];
  it.each(cliOnly)('no API actor (%j) may touch a superadmin account (%j -> %j)', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).toThrow(SUPERADMIN_CLI_ONLY_MESSAGE);
  });

  it('the super administrator manages office staff and older accounts and alone gives roles; a department admin manages existing reviewers only', () => {
    expect(managedRoles('superadmin')).toEqual(['submitter', 'reviewer', 'department_admin', 'admin']);
    expect(grantableRoles('superadmin')).toEqual(['department_admin', 'reviewer']);
    expect(managedRoles('department_admin')).toEqual(['reviewer']);
    expect(grantableRoles('department_admin')).toEqual([]);
    for (const role of ['admin', 'reviewer', 'submitter'] as const) {
      expect(managedRoles(role)).toEqual([]);
      expect(grantableRoles(role)).toEqual([]);
    }
  });
});
