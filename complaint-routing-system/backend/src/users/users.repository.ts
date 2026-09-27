/**
 * Minimal read-only access to `users`, used by ActorGuard. No endpoints and no
 * credentials: roadmap step 4 adds accounts, login and JWT.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

export type ActorRole = 'submitter' | 'reviewer' | 'admin';

export interface Actor {
  user_id: string;
  username: string;
  display_name: string;
  role: ActorRole;
}

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DatabaseService) {}

  async findById(userId: string): Promise<Actor | null> {
    const { rows } = await this.db.query<Actor>(
      'SELECT user_id, username, display_name, role FROM users WHERE user_id = $1',
      [userId],
    );
    return rows[0] ?? null;
  }
}
