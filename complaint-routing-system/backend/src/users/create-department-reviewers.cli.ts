/**
 * Create one department-scoped reviewer account per seeded department
 * (department-scoped review).
 *
 *   npm run users:create-department-reviewers
 *
 * Connects as the RUNTIME role from backend/.env, reads the departments table
 * (the fallback "Needs Manual Review" included: its account triages what the
 * model could not route), and for each department without an account creates
 * an active reviewer scoped to it, with a generated 20-character password,
 * printed ONCE. The username is the local part of the department's contact
 * e-mail (facilities@example.org -> facilities), the display name the
 * department's name. A department that already has a scoped reviewer, or
 * whose username is taken, is skipped and reported; nothing is changed for it.
 * Each creation is audited as `user.created` (actor null, via cli).
 */
import { Client } from 'pg';

import { hashPassword } from '../auth/password';
import { checkUsername } from '../auth/password-policy';
import configuration from '../config/configuration';
import { explainConnectionError, loadBackendEnv } from '../database/migration-config';
import { generatePassword } from './create-admin.cli';

interface TxClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface DepartmentReviewerResult {
  department: string;
  username: string;
  /** `created` with the one-time password, else why it was skipped */
  outcome: 'created' | 'department_has_reviewer' | 'username_taken';
  user_id?: string;
  password?: string;
}

export const usernameFor = (contactEmail: string): string => checkUsername(contactEmail.split('@')[0].toLowerCase());

/** Creates the missing accounts, one transaction each; never touches existing rows. Exported for the database tests. */
export async function createDepartmentReviewers(client: TxClient): Promise<DepartmentReviewerResult[]> {
  const { rows: departments } = await client.query('SELECT name, contact_email FROM departments ORDER BY name');
  const results: DepartmentReviewerResult[] = [];
  for (const row of departments) {
    const department = String(row.name);
    const username = usernameFor(String(row.contact_email));
    const scoped = await client.query("SELECT 1 FROM users WHERE department_name = $1 AND role = 'reviewer' LIMIT 1", [department]);
    if (scoped.rows.length) {
      results.push({ department, username, outcome: 'department_has_reviewer' });
      continue;
    }
    const taken = await client.query('SELECT 1 FROM users WHERE username = $1', [username]);
    if (taken.rows.length) {
      results.push({ department, username, outcome: 'username_taken' });
      continue;
    }
    const password = generatePassword();
    const hash = await hashPassword(password);
    await client.query('BEGIN');
    try {
      const { rows } = await client.query(
        `INSERT INTO users (username, display_name, role, password_hash, is_active, department_name)
         VALUES ($1, $2, 'reviewer', $3, true, $4) RETURNING user_id`,
        [username, department, hash, department],
      );
      const userId = String(rows[0].user_id);
      await client.query(
        "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES (NULL, 'user.created', 'user', $1, $2)",
        [userId, JSON.stringify({ role: 'reviewer', department_name: department, via: 'cli' })],
      );
      await client.query('COMMIT');
      results.push({ department, username, outcome: 'created', user_id: userId, password });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }
  return results;
}

async function main(): Promise<number> {
  loadBackendEnv();
  const db = configuration().database;
  const client = new Client({ connectionString: db.url });
  try {
    try {
      await client.connect();
    } catch (error) {
      console.error(explainConnectionError(error, { host: db.host, port: db.port, database: db.name, user: db.user, url: db.url }));
      return 1;
    }
    const results = await createDepartmentReviewers(client);
    for (const r of results) {
      if (r.outcome === 'created') console.log(`created reviewer "${r.username}" for "${r.department}" (user_id ${r.user_id}); initial password (shown once): ${r.password}`);
      else if (r.outcome === 'department_has_reviewer') console.log(`skipped "${r.department}": a scoped reviewer already exists`);
      else console.log(`skipped "${r.department}": username "${r.username}" is taken by another account`);
    }
    if (results.some((r) => r.outcome === 'created')) {
      console.log('each account should log in with POST /api/auth/login and change its password with POST /api/auth/password');
    }
    return 0;
  } catch (error) {
    console.error((error as Error).message ?? String(error));
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (require.main === module) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
