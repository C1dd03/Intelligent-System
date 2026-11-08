/**
 * Deactivate the named accounts, for consolidating redundant ones. Nothing is
 * deleted: the rows, their user ids, password hashes, decisions and audit
 * history stay; a deactivated account cannot sign in, and its tokens stop
 * working at once (ActorGuard re-reads the account on every request).
 *
 *   npm run users:deactivate -- --username <name> [--username <name> ...]           dry run: shows the plan, changes nothing
 *   npm run users:deactivate -- --username <name> [--username <name> ...] --apply   deactivates them
 *
 * Connects as the RUNTIME role from backend/.env, like the other user tools.
 * Every named account must exist and none may be a super administrator: one
 * unknown, repeated or superadmin name stops the whole run before anything
 * changes. Already inactive accounts are reported and left alone. With
 * --apply all changes are made in one transaction, each audited as
 * `user.updated` `{ changed: ['is_active'], is_active: false, via: 'cli' }`
 * (actor null), the same shape as a deactivation in Admin -> Users. Only the
 * named accounts are touched.
 */
import { Client } from 'pg';

import { checkUsername } from '../auth/password-policy';
import configuration from '../config/configuration';
import { explainConnectionError, loadBackendEnv } from '../database/migration-config';

interface TxClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface DeactivationPlanRow {
  username: string;
  user_id: string;
  role: string;
  department_name: string | null;
  /** decisions this account recorded; they stay on record */
  decisions: number;
  outcome: 'deactivate' | 'already_inactive';
}

export const APPLY_FLAG = '--apply';
export const SUPERADMIN_NOT_DEACTIVATED = 'super administrator accounts are not deactivated with this tool';

/** Reads and checks the named accounts (FOR UPDATE inside a transaction); throws before any change on a bad list. */
async function plan(client: TxClient, usernames: string[], lock: boolean): Promise<DeactivationPlanRow[]> {
  if (!usernames.length) throw new Error('name at least one account: --username <name>');
  const seen = new Set<string>();
  for (const name of usernames) {
    checkUsername(name);
    if (seen.has(name)) throw new Error(`"${name}" is listed twice; nothing changed`);
    seen.add(name);
  }
  const { rows } = await client.query(
    `SELECT u.user_id, u.username, u.role, u.department_name, u.is_active,
            (SELECT count(*)::int FROM reviews r WHERE r.reviewer_id = u.user_id) AS decisions
     FROM users u WHERE u.username = ANY($1::text[]) ORDER BY u.username${lock ? ' FOR UPDATE OF u' : ''}`,
    [usernames],
  );
  const found = new Map(rows.map((r) => [String(r.username), r]));
  const unknown = usernames.filter((n) => !found.has(n));
  if (unknown.length) throw new Error(`no account with username ${unknown.map((n) => `"${n}"`).join(', ')}; nothing changed`);
  const superadmins = rows.filter((r) => r.role === 'superadmin').map((r) => `"${String(r.username)}"`);
  if (superadmins.length) throw new Error(`${SUPERADMIN_NOT_DEACTIVATED}: ${superadmins.join(', ')}; nothing changed`);
  return usernames.map((name) => {
    const r = found.get(name)!;
    return {
      username: name, user_id: String(r.user_id), role: String(r.role),
      department_name: r.department_name === null ? null : String(r.department_name),
      decisions: Number(r.decisions), outcome: r.is_active ? 'deactivate' : 'already_inactive',
    };
  });
}

/** What --apply would do; changes nothing. Exported for the database tests. */
export function planDeactivation(client: TxClient, usernames: string[]): Promise<DeactivationPlanRow[]> {
  return plan(client, usernames, false);
}

/** Deactivates the named accounts in one transaction, audited; throws (nothing changed) on a bad list. Exported for the database tests. */
export async function deactivateUsers(client: TxClient, usernames: string[]): Promise<DeactivationPlanRow[]> {
  await client.query('BEGIN');
  try {
    const rows = await plan(client, usernames, true);
    for (const row of rows.filter((r) => r.outcome === 'deactivate')) {
      await client.query('UPDATE users SET is_active = false WHERE user_id = $1 AND is_active', [row.user_id]);
      await client.query(
        "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES (NULL, 'user.updated', 'user', $1, $2)",
        [row.user_id, JSON.stringify({ changed: ['is_active'], is_active: false, via: 'cli' })],
      );
    }
    await client.query('COMMIT');
    return rows;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

function parseArgs(argv: string[]): { usernames: string[]; apply: boolean } {
  const usernames: string[] = [];
  let apply = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === APPLY_FLAG) apply = true;
    else if (argv[i] === '--username' && argv[i + 1] !== undefined) usernames.push(argv[++i]);
    else throw new Error(`unknown argument "${argv[i]}"`);
  }
  return { usernames, apply };
}

async function main(argv: string[]): Promise<number> {
  let args: { usernames: string[]; apply: boolean };
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`${(error as Error).message}; usage: npm run users:deactivate -- --username <name> [--username <name> ...] [${APPLY_FLAG}]`);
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
    const rows = args.apply ? await deactivateUsers(client, args.usernames) : await planDeactivation(client, args.usernames);
    console.log(`target: ${db.host}:${db.port}/${db.name}`);
    console.table(rows.map((r) => ({ username: r.username, role: r.role, office: r.department_name, decisions: r.decisions, outcome: r.outcome })));
    const changing = rows.filter((r) => r.outcome === 'deactivate').length;
    if (args.apply) console.log(`deactivated ${changing} account(s), audited as user.updated (via cli); nothing deleted`);
    else console.log(`dry run: ${changing} account(s) would be deactivated; nothing changed. Add ${APPLY_FLAG} to deactivate them.`);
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
