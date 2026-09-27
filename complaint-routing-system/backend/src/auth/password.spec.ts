import { hashPassword, verifyPassword } from './password';

describe('U1 scrypt password hashing', () => {
  jest.setTimeout(30000);

  it('hashes and verifies; a wrong password fails', async () => {
    const stored = await hashPassword('correct horse battery staple');
    expect(stored).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword('correct horse battery staple', stored)).toBe(true);
    expect(await verifyPassword('correct horse battery stapl', stored)).toBe(false);
  });

  it('salts randomly: two hashes of the same password differ', async () => {
    const [a, b] = await Promise.all([hashPassword('same password here'), hashPassword('same password here')]);
    expect(a).not.toBe(b);
    expect(await verifyPassword('same password here', a)).toBe(true);
    expect(await verifyPassword('same password here', b)).toBe(true);
  });

  it('a tampered, empty or malformed stored string verifies false without throwing', async () => {
    const stored = await hashPassword('correct horse battery staple');
    const parts = stored.split('$');
    const tampered = [...parts.slice(0, 5), (parts[5][0] === 'A' ? 'B' : 'A') + parts[5].slice(1)].join('$');
    expect(await verifyPassword('correct horse battery staple', tampered)).toBe(false);
    for (const bad of ['', 'scrypt$', 'bcrypt$10$abc', 'scrypt$x$8$1$aGk=$aGk=', 'scrypt$32768$8$1$$', null, undefined]) {
      expect(await verifyPassword('anything', bad as string)).toBe(false);
    }
  });
});
