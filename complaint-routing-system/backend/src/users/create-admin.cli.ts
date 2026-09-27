/**
 * Create the first admin account (decision F3).
 *
 *   npm run users:create-admin -- --username <name> --display-name "<name>"
 *
 * Connects as the RUNTIME role from backend/.env (never the owner role),
 * creates an active admin with a generated 20-character password, records
 * `user.created` (actor null, via cli) in the same transaction, and prints
 * the password ONCE. Change it after the first login (POST /api/auth/password).
 * An existing username exits 1 without changes.
 */
import { randomInt } from 'node:crypto';

import { Client } from 'pg';

import { checkDisplayName, checkUsername } from '../auth/password-policy';
import { hashPassword } from '../auth/password';
import configuration from '../config/configuration';
import { explainConnectionError, loadBackendEnv } from '../database/migration-config';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export const GENERATED_PASSWORD_LENGTH = 20;

export function generatePassword(length: number = GENERATED_PASSWORD_LENGTH): string {
  return Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

interface TxClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/** Creates the admin in one transaction; throws when the username exists. Exported for the database tests. */
export async function createAdmin(client: TxClient, username: string, displayName: string): Promise<{ user_id: string; password: string }> {
  checkUsername(username);
  checkDisplayName(displayName);
  const existing = await client.query('SELECT 1 FROM users WHERE username = $1', [username]);
  if (existing.rows.length) throw new Error(`username "${username}" already exists; nothing changed`);
  const password = generatePassword();
  const hash = await hashPassword(password);
  await client.query('BEGIN');
  try {
    const { rows } = await client.query(
      "INSERT INTO users (username, display_name, role, password_hash, is_active) VALUES ($1, $2, 'admin', $3, true) RETURNING user_id",
      [username, displayName, hash],
    );
    const userId = String(rows[0].user_id);
    await client.query(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES (NULL, 'user.created', 'user', $1, $2)",
      [userId, JSON.stringify({ role: 'admin', via: 'cli' })],
    );
    await client.query('COMMIT');
    return { user_id: userId, password };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

function argValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  loadBackendEnv();
  const username = argValue(argv, '--username');
  const displayName = argValue(argv, '--display-name');
  if (!username || !displayName) {
    console.error('usage: npm run users:create-admin -- --username <name> --display-name "<name>"');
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
    const result = await createAdmin(client, username, displayName);
    console.log(`created admin "${username}" (user_id ${result.user_id})`);
    console.log(`initial password (shown once): ${result.password}`);
    console.log('log in with POST /api/auth/login and change it immediately with POST /api/auth/password');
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
