/**
 * Set a new generated password for an existing account, for when a password is
 * lost. The only recovery path for a super administrator (no API call can
 * change a superadmin account); for other accounts an administrator can also
 * use Admin -> Users -> Reset password.
 *
 *   npm run users:reset-password -- --username <name>
 *
 * Connects as the RUNTIME role from backend/.env (never the owner role), like
 * create-admin.cli.ts: whoever can run it can already reach the database.
 * Writes the scrypt hash and an audit row `user.password_reset` (actor null,
 * `via: cli`) in one transaction and prints the new password ONCE. Tokens
 * already issued keep working until they expire (8 hours), as with every reset.
 * An unknown username exits 1 without changes.
 */
import { Client } from 'pg';

import { hashPassword } from '../auth/password';
import configuration from '../config/configuration';
import { explainConnectionError, loadBackendEnv } from '../database/migration-config';
import { generatePassword } from './create-admin.cli';

interface TxClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface ResetResult {
  user_id: string;
  role: string;
  is_active: boolean;
  password: string;
}

/** Resets the password in one transaction; throws when the username is unknown. Exported for the database tests. */
export async function resetPassword(client: TxClient, username: string): Promise<ResetResult> {
  const found = await client.query('SELECT user_id, role, is_active FROM users WHERE username = $1', [username]);
  if (!found.rows.length) throw new Error(`no account with username "${username}"; nothing changed`);
  const user = found.rows[0];
  const password = generatePassword();
  const hash = await hashPassword(password);
  await client.query('BEGIN');
  try {
    await client.query('UPDATE users SET password_hash = $2 WHERE user_id = $1', [user.user_id, hash]);
    await client.query(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES (NULL, 'user.password_reset', 'user', $1, $2)",
      [user.user_id, JSON.stringify({ via: 'cli' })],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
  return { user_id: String(user.user_id), role: String(user.role), is_active: Boolean(user.is_active), password };
}

function argValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  loadBackendEnv();
  const username = argValue(argv, '--username');
  if (!username) {
    console.error('usage: npm run users:reset-password -- --username <name>');
    return 1;
  }
  const db = configuration().database;
  const client = new Client({ connectionString: db.url });
  try {
    try {
      await client.connect();
    } catch (error) {
      console.error(explainConnectionError(error, { host: db.host, port: db.port, database: db.name, user: db.user, url: db.url }));
      return 1;
    }
    const result = await resetPassword(client, username);
    console.log(`new password set for ${result.role} "${username}" (user_id ${result.user_id})`);
    console.log(`new password (shown once): ${result.password}`);
    if (!result.is_active) console.log('note: this account is deactivated; an administrator must activate it before it can sign in');
    console.log('sign in and change it immediately (your name -> Change password)');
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
