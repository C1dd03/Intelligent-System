/**
 * Accounts. Only the login lookup (`findByUsername`) ever selects
 * `password_hash`; every other read leaves it out. Users are never deleted
 * (reviews and audit rows reference them): deactivate instead.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';

export type ActorRole = 'submitter' | 'reviewer' | 'admin';
export const ROLES: readonly ActorRole[] = ['submitter', 'reviewer', 'admin'];

/** What controllers and services see as "who is calling". */
export interface Actor {
  user_id: string;
  username: string;
  display_name: string;
  role: ActorRole;
}

export interface UserAccount extends Actor {
  is_active: boolean;
  created_at_utc: Date | string;
}

/** Admin-facing view: `has_password` instead of the hash. */
export interface UserView extends Actor {
  is_active: boolean;
  has_password: boolean;
  created_at_utc: string;
}

/** Login lookup only. */
export interface Credentials extends UserAccount {
  password_hash: string | null;
}

export interface UserPatch {
  display_name?: string;
  role?: ActorRole;
  is_active?: boolean;
}

const VIEW_COLUMNS = 'user_id, username, display_name, role, is_active, password_hash IS NOT NULL AS has_password, created_at_utc';

const toView = (row: Record<string, unknown>): UserView => ({
  user_id: String(row.user_id),
  username: String(row.username),
  display_name: String(row.display_name),
  role: row.role as ActorRole,
  is_active: Boolean(row.is_active),
  has_password: Boolean(row.has_password),
  created_at_utc: row.created_at_utc instanceof Date ? row.created_at_utc.toISOString() : String(row.created_at_utc),
});

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DatabaseService) {}

  /** Used by ActorGuard on every request: never the hash. */
  async findById(userId: string, client: Queryable = this.db): Promise<UserAccount | null> {
    const { rows } = await client.query<UserAccount>(
      'SELECT user_id, username, display_name, role, is_active, created_at_utc FROM users WHERE user_id = $1',
      [userId],
    );
    return rows[0] ?? null;
  }

  /** Login only: includes the hash. */
  async findByUsername(username: string, client: Queryable = this.db): Promise<Credentials | null> {
    const { rows } = await client.query<Credentials>(
      'SELECT user_id, username, display_name, role, is_active, created_at_utc, password_hash FROM users WHERE username = $1',
      [username],
    );
    return rows[0] ?? null;
  }

  async viewById(userId: string, client: Queryable = this.db): Promise<UserView | null> {
    const { rows } = await client.query(`SELECT ${VIEW_COLUMNS} FROM users WHERE user_id = $1`, [userId]);
    return rows[0] ? toView(rows[0]) : null;
  }

  async list(client: Queryable = this.db): Promise<UserView[]> {
    const { rows } = await client.query(`SELECT ${VIEW_COLUMNS} FROM users ORDER BY username`);
    return rows.map(toView);
  }

  async create(
    client: Queryable, input: { username: string; display_name: string; role: ActorRole; password_hash: string | null },
  ): Promise<UserView> {
    const { rows } = await client.query(
      `INSERT INTO users (username, display_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING ${VIEW_COLUMNS}`,
      [input.username, input.display_name, input.role, input.password_hash],
    );
    return toView(rows[0]);
  }

  async update(client: Queryable, userId: string, patch: UserPatch): Promise<UserView | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [column, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (!['display_name', 'role', 'is_active'].includes(column)) throw new Error(`not an updatable column: ${column}`);
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    }
    if (!sets.length) return this.viewById(userId, client);
    values.push(userId);
    const { rows } = await client.query(`UPDATE users SET ${sets.join(', ')} WHERE user_id = $${values.length} RETURNING ${VIEW_COLUMNS}`, values);
    return rows[0] ? toView(rows[0]) : null;
  }

  async setPasswordHash(client: Queryable, userId: string, passwordHash: string): Promise<boolean> {
    const result = await client.query('UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, passwordHash]);
    return (result.rowCount ?? 0) > 0;
  }
}
