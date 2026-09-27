import type { Client } from 'pg';

import { seed } from '../../src/database/migrator';
import { expectRejected, FALLBACK_DEPARTMENT, ownerClient, resetTestDatabase, routingSnapshot, SEEDS_DIR } from './support';

async function tableContents(owner: Client) {
  const categories = (await owner.query('SELECT name FROM categories ORDER BY name')).rows.map((r) => String(r.name));
  const departments = (await owner.query('SELECT name, contact_email, is_fallback FROM departments ORDER BY name')).rows.map((r) => ({
    name: String(r.name), contact_email: String(r.contact_email), is_fallback: Boolean(r.is_fallback),
  }));
  const routingRows = (await owner.query('SELECT category_name, department_name FROM category_routing ORDER BY category_name')).rows;
  const routing = Object.fromEntries(routingRows.map((r) => [String(r.category_name), String(r.department_name)]));
  return { categories, departments, routing };
}

describe('seeds', () => {
  let owner: Client;

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
  });

  afterAll(async () => {
    await owner.end();
  });

  it('S1: seeded tables equal database/seeds/routing.snapshot.json exactly', async () => {
    const snapshot = routingSnapshot();
    const actual = await tableContents(owner);
    expect(actual.categories).toEqual(snapshot.categories);
    expect(actual.departments).toEqual(snapshot.departments);
    expect(actual.routing).toEqual(snapshot.routing);
    expect(actual.categories).toHaveLength(10);
    expect(actual.departments).toHaveLength(9);
    expect(Object.keys(actual.routing)).toHaveLength(10);
    // every routed department exists and the fallback is never a routing target
    for (const department of Object.values(actual.routing)) {
      expect(actual.departments.map((d) => d.name)).toContain(department);
      expect(department).not.toBe(snapshot.fallback_department);
    }
  });

  it('S2: seeding twice leaves identical contents', async () => {
    const before = await tableContents(owner);
    const counts = await seed(owner, SEEDS_DIR);
    expect(counts).toEqual({ categories: 10, departments: 9, category_routing: 10 });
    expect(await tableContents(owner)).toEqual(before);
  });

  it('S3: exactly one fallback department; a second one is rejected', async () => {
    const { rows } = await owner.query('SELECT name FROM departments WHERE is_fallback');
    expect(rows.map((r) => r.name)).toEqual([FALLBACK_DEPARTMENT]);
    await expectRejected(
      owner,
      "INSERT INTO departments (name, contact_email, is_fallback) VALUES ('Another Fallback', 'x@example.org', true)",
      [],
      /duplicate key value violates unique constraint "departments_single_fallback"/,
    );
    await owner.query("DELETE FROM departments WHERE name = 'Another Fallback'"); // no-op safety: the insert never happened
  });
});
