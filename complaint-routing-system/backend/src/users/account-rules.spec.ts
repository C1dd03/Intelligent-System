import { ForbiddenError } from '../common/errors';
import {
  ADMIN_SCOPE_MESSAGE, assertCanManage, isAdministrator, managedRoles, roleSatisfies, SUPERADMIN_CLI_ONLY_MESSAGE,
} from './account-rules';
import { ActorRole } from './users.repository';

describe('roleSatisfies (ActorGuard role hierarchy)', () => {
  it('admits a role a route names', () => {
    expect(roleSatisfies('reviewer', ['reviewer', 'admin'])).toBe(true);
    expect(roleSatisfies('admin', ['admin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['superadmin'])).toBe(true);
  });

  it('lets a superadmin through every route open to admins', () => {
    expect(roleSatisfies('superadmin', ['admin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer', 'admin'])).toBe(true);
  });

  it('never lets a superadmin record review decisions (reviewer-only routes)', () => {
    expect(roleSatisfies('superadmin', ['reviewer'])).toBe(false);
  });

  it('does not lift any other role', () => {
    expect(roleSatisfies('admin', ['superadmin'])).toBe(false);
    expect(roleSatisfies('admin', ['reviewer'])).toBe(false);
    expect(roleSatisfies('reviewer', ['admin'])).toBe(false);
    expect(roleSatisfies('submitter', ['reviewer', 'admin'])).toBe(false);
  });
});

describe('assertCanManage', () => {
  const allowed: [ActorRole, ActorRole | null, ActorRole | null][] = [
    ['admin', null, 'submitter'],
    ['admin', null, 'reviewer'],
    ['admin', 'submitter', 'reviewer'],
    ['admin', 'reviewer', 'reviewer'],
    ['superadmin', null, 'admin'],
    ['superadmin', 'reviewer', 'admin'],
    ['superadmin', 'admin', 'reviewer'],
    ['superadmin', 'admin', 'admin'],
  ];
  it.each(allowed)('%s may manage %s -> %s', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).not.toThrow();
  });

  const adminScope: [ActorRole, ActorRole | null, ActorRole | null][] = [
    ['admin', null, 'admin'],
    ['admin', 'reviewer', 'admin'],
    ['admin', 'admin', 'admin'],
    ['admin', 'admin', 'reviewer'],
    ['reviewer', null, 'submitter'],
    ['submitter', 'submitter', 'submitter'],
  ];
  it.each(adminScope)('%s may not manage %s -> %s', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).toThrow(ForbiddenError);
    expect(() => assertCanManage(actor, current, next)).toThrow(ADMIN_SCOPE_MESSAGE);
  });

  const cliOnly: [ActorRole, ActorRole | null, ActorRole | null][] = [
    ['superadmin', null, 'superadmin'],
    ['superadmin', 'admin', 'superadmin'],
    ['superadmin', 'superadmin', 'superadmin'],
    ['superadmin', 'superadmin', 'admin'],
    ['admin', null, 'superadmin'],
  ];
  it.each(cliOnly)('no API actor (%s) may touch a superadmin account (%s -> %s)', (actor, current, next) => {
    expect(() => assertCanManage(actor, current, next)).toThrow(SUPERADMIN_CLI_ONLY_MESSAGE);
  });

  it('managedRoles lists what each role manages', () => {
    expect(managedRoles('superadmin')).toEqual(['submitter', 'reviewer', 'admin']);
    expect(managedRoles('admin')).toEqual(['submitter', 'reviewer']);
    expect(managedRoles('reviewer')).toEqual([]);
    expect(managedRoles('submitter')).toEqual([]);
  });

  it('isAdministrator covers admin and superadmin only', () => {
    expect(['submitter', 'reviewer', 'admin', 'superadmin'].map((r) => isAdministrator(r as ActorRole)))
      .toEqual([false, false, true, true]);
  });
});
