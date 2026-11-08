/**
 * Create the staff accounts of every seeded department (migration 008). By
 * default one account per office: its department admin, who reviews the
 * office's complaints and manages its accounts. Separate reviewer accounts are
 * optional (--with-reviewers), for offices that later split the two duties.
 *
 *   npm run users:create-department-accounts                       one department admin per office
 *   npm run users:create-department-accounts -- --with-reviewers   and one reviewer per office
 *
 * Connects as the RUNTIME role from backend/.env, reads the departments table
 * (the fallback "Needs Manual Review" included: its staff triage what the
 * model could not route), and for each department creates
 *   <name>.admin     role department_admin, display name "<department> admin"
 *   <name>.reviewer  role reviewer,         display name "<department> reviewer"   (--with-reviewers only)
 * where <name> is the local part of the department's contact e-mail
 * (facilities@example.org -> facilities.admin, facilities.reviewer). Each is
 * active, belongs to the department, and gets a generated 20-character
 * password printed ONCE. A username that already exists is skipped and
 * reported, and nothing is changed for it, so a second run creates only what
 * is missing. Each creation is audited as `user.created` (actor null, via cli).
 * Permissions come from the role and the office, never from the username.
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

export type DepartmentAccountRole = 'department_admin' | 'reviewer';

/** The two accounts every office gets: role, username suffix, display-name suffix. */
export const DEPARTMENT_ACCOUNTS: ReadonlyArray<{ role: DepartmentAccountRole; suffix: string; label: string }> = [
  { role: 'department_admin', suffix: 'admin', label: 'admin' },
  { role: 'reviewer', suffix: 'reviewer', label: 'reviewer' },
];

export interface DepartmentAccountResult {
  department: string;
  role: DepartmentAccountRole;
  username: string;
  /** `created` with the one-time password; `exists` when this run's account is already there; `username_taken` by another account */
  outcome: 'created' | 'exists' | 'username_taken';
  user_id?: string;
  password?: string;
}

export const usernameFor = (contactEmail: string, suffix: string): string =>
  checkUsername(`${contactEmail.split('@')[0].toLowerCase()}.${suffix}`);

export const WITH_REVIEWERS_FLAG = '--with-reviewers';

/**
 * Creates the missing accounts, one transaction each; never touches existing rows: the department admins, and the
 * reviewers too with `withReviewers`. Exported for the database tests.
 */
export async function createDepartmentAccounts(client: TxClient, options: { withReviewers?: boolean } = {}): Promise<DepartmentAccountResult[]> {
  const accounts = DEPARTMENT_ACCOUNTS.filter((a) => a.role === 'department_admin' || options.withReviewers);
  const { rows: departments } = await client.query('SELECT name, contact_email FROM departments ORDER BY name');
  const results: DepartmentAccountResult[] = [];
  for (const row of departments) {
    const department = String(row.name);
    for (const account of accounts) {
      const username = usernameFor(String(row.contact_email), account.suffix);
      const { rows: existing } = await client.query('SELECT role, department_name FROM users WHERE username = $1', [username]);
      if (existing.length) {
        const same = existing[0].role === account.role && existing[0].department_name === department;
        results.push({ department, role: account.role, username, outcome: same ? 'exists' : 'username_taken' });
        continue;
      }
      const password = generatePassword();
      const hash = await hashPassword(password);
      await client.query('BEGIN');
      try {
        const { rows } = await client.query(
          `INSERT INTO users (username, display_name, role, password_hash, is_active, department_name)
           VALUES ($1, $2, $3, $4, true, $5) RETURNING user_id`,
          [username, `${department} ${account.label}`, account.role, hash, department],
        );
        const userId = String(rows[0].user_id);
        await client.query(
          "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES (NULL, 'user.created', 'user', $1, $2)",
          [userId, JSON.stringify({ role: account.role, department_name: department, via: 'cli' })],
        );
        await client.query('COMMIT');
        results.push({ department, role: account.role, username, outcome: 'created', user_id: userId, password });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }
  }
  return results;
}

const ROLE_WORDS: Record<DepartmentAccountRole, string> = { department_admin: 'department admin', reviewer: 'reviewer' };

async function main(args: string[]): Promise<number> {
  const unknown = args.filter((a) => a !== WITH_REVIEWERS_FLAG);
  if (unknown.length) {
    console.error(`unknown argument ${unknown.join(' ')}; usage: npm run users:create-department-accounts [-- ${WITH_REVIEWERS_FLAG}]`);
    return 1;
  }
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
    const results = await createDepartmentAccounts(client, { withReviewers: args.includes(WITH_REVIEWERS_FLAG) });
    for (const r of results) {
      const who = `${ROLE_WORDS[r.role]} "${r.username}" for "${r.department}"`;
      if (r.outcome === 'created') console.log(`created ${who} (user_id ${r.user_id}); initial password (shown once): ${r.password}`);
      else if (r.outcome === 'exists') console.log(`skipped ${who}: it already exists`);
      else console.log(`skipped ${who}: username "${r.username}" is taken by another account`);
    }
    if (results.some((r) => r.outcome === 'created')) {
      console.log('each account should sign in and change its password (user menu -> Change password)');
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
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
