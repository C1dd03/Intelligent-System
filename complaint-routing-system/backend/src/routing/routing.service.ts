/**
 * Read-only access to categories, departments and category_routing (seeded
 * from src/routing.py). Read on every call: the tables are small and the
 * runtime role can only SELECT them. No write method exists.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';
import { DepartmentRow, RoutingTable } from './routing-table';

@Injectable()
export class RoutingService {
  constructor(private readonly db: DatabaseService) {}

  async snapshot(client: Queryable = this.db): Promise<RoutingTable> {
    const [categories, departments, routing] = await Promise.all([
      client.query<{ name: string }>('SELECT name FROM categories ORDER BY name'),
      client.query<DepartmentRow>('SELECT name, contact_email, is_fallback FROM departments ORDER BY name'),
      client.query<{ category_name: string; department_name: string }>(
        'SELECT category_name, department_name FROM category_routing ORDER BY category_name',
      ),
    ]);
    const fallback = departments.rows.find((d) => d.is_fallback);
    if (!fallback) throw new Error('departments has no fallback row; run npm run db:seed');
    return new RoutingTable(
      categories.rows.map((r) => r.name),
      departments.rows,
      new Map(routing.rows.map((r) => [r.category_name, r.department_name])),
      fallback.name,
    );
  }

  async route(category: string | null | undefined): Promise<string> {
    return (await this.snapshot()).route(category);
  }

  async isKnownCategory(name: string): Promise<boolean> {
    return (await this.snapshot()).isKnownCategory(name);
  }

  async fallbackDepartment(): Promise<string> {
    return (await this.snapshot()).fallbackDepartment();
  }

  async expectedPredictedDepartment(prediction: { predicted_category: string | null; needs_manual_review: boolean }): Promise<string> {
    return (await this.snapshot()).expectedPredictedDepartment(prediction);
  }
}
