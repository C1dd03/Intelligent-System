import type { Client } from 'pg';

import { hashPassword } from '../../src/auth/password';
import { expectRejected, insertUser, ownerClient, PERMISSION_DENIED, resetTestDatabase, runtimeClient } from './support';

describe('B13: migration 002 (user credentials) privileges, as the runtime role', () => {
  let owner: Client;
  let runtime: Client;
  let userId: string;

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    userId = await insertUser(runtime, 'reviewer');
  });

  afterAll(async () => {
    await runtime.end();
    await owner.end();
  });

  it('the migrations are recorded in order (001 to 008)', async () => {
    const { rows } = await owner.query('SELECT filename FROM schema_migrations ORDER BY filename');
    expect(rows.map((r) => r.filename)).toEqual([
      '001_initial_schema.sql', '002_user_credentials.sql', '003_dataset_manifest_hash.sql', '004_reviewer_departments.sql',
      '005_complaint_location.sql', '006_superadmin_role.sql', '007_office_workflow.sql', '008_department_admin.sql',
    ]);
  });

  it('new rows default to is_active true and no password', async () => {
    const { rows } = await runtime.query('SELECT is_active, password_hash FROM users WHERE user_id = $1', [userId]);
    expect(rows[0]).toEqual({ is_active: true, password_hash: null });
  });

  it('UPDATE of display_name, role, password_hash and is_active succeeds', async () => {
    const hash = await hashPassword('a valid password here');
    await runtime.query('UPDATE users SET display_name = $2 WHERE user_id = $1', [userId, 'Renamed']);
    await runtime.query("UPDATE users SET role = 'admin' WHERE user_id = $1", [userId]);
    await runtime.query('UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, hash]);
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = $1', [userId]);
    const { rows } = await runtime.query('SELECT display_name, role, is_active, password_hash FROM users WHERE user_id = $1', [userId]);
    expect(rows[0]).toEqual({ display_name: 'Renamed', role: 'admin', is_active: false, password_hash: hash });
  });

  it('UPDATE of username, user_id or created_at_utc is denied', async () => {
    await expectRejected(runtime, "UPDATE users SET username = 'renamed' WHERE user_id = $1", [userId], PERMISSION_DENIED);
    await expectRejected(runtime, 'UPDATE users SET user_id = gen_random_uuid() WHERE user_id = $1', [userId], PERMISSION_DENIED);
    await expectRejected(runtime, 'UPDATE users SET created_at_utc = now() WHERE user_id = $1', [userId], PERMISSION_DENIED);
  });

  it('DELETE and TRUNCATE on users are denied', async () => {
    await expectRejected(runtime, 'DELETE FROM users WHERE user_id = $1', [userId], PERMISSION_DENIED);
    await expectRejected(runtime, 'TRUNCATE users CASCADE', [], PERMISSION_DENIED);
  });

  it('a password_hash that is not an scrypt string violates the CHECK', async () => {
    await expectRejected(runtime, 'UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, 'bcrypt$10$abc'], /violates check constraint/);
    await expectRejected(runtime, 'UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, 'plaintext'], /violates check constraint/);
  });
});
