/**
 * Step 6: label quality and exclusions (H3) and the versioned export with
 * duplicate groups (H4), over HTTP against the test database. Exports go to a
 * temporary directory (createTestApp).
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Client } from 'pg';

import { FILE_CHANGED } from '../../src/datasets/datasets.service';
import { ALREADY_EXCLUDED, EXCLUSION_REASON_REQUIRED } from '../../src/reviews/reviews.service';
import { insertPrediction, insertUser, ownerClient, resetTestDatabase, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { MlStub } from './ml-stub';

/** Minimal RFC 4180 reader for the exported files. */
function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; } else field += ch;
  }
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

describe('datasets API', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let reviewer2: string;
  let admin: string;
  const texts: string[] = [];

  const submit = async (text: string) => {
    stub.reset();
    texts.push(text);
    const res = await t.http.post('/api/complaints').send({ text });
    expect(res.status).toBe(201);
    return res.body;
  };
  const review = async (id: string, body: object, actor = reviewer) => {
    const res = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', t.bearer(actor)).send(body);
    expect(res.status).toBe(201);
    return res.body;
  };
  const exportAs = (body: object, actor = admin) => t.http.post('/api/datasets').set('Authorization', t.bearer(actor)).send(body);
  const setQuality = (reviewId: string, label_quality: unknown, actor = admin) =>
    t.http.patch(`/api/reviews/${reviewId}/label-quality`).set('Authorization', t.bearer(actor)).send({ label_quality });
  const exclude = (reviewId: string, reason: unknown, actor = admin) =>
    t.http.post(`/api/reviews/${reviewId}/exclusion`).set('Authorization', t.bearer(actor)).send({ reason });
  const rowsOf = (manifest: { file: string }) => parseCsv(readFileSync(manifest.file, 'utf8'));

  let e1: { a: string; b: string; c: string; f: string; fReview: string; v001: { file: string; sha256: string } };

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
    reviewer2 = await insertUser(runtime, 'reviewer');
    admin = await insertUser(runtime, 'superadmin');   // supervises: the administrator role is retired
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
  });

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
    rmSync(t.exportsDir, { recursive: true, force: true });
  });

  it('E1 (test_export_is_versioned_labelled_and_duplicate_grouped)', async () => {
    const a = await submit('garbage not collected bins waste');
    await review(a.complaint.complaint_id, { decision: 'confirmed' });
    const b = await submit('  Garbage not collected bins waste  ');       // the stub normalises to the same text as a
    await review(b.complaint.complaint_id, { decision: 'confirmed' });
    const c = await submit('water leak pipe burst');
    await review(c.complaint.complaint_id, { decision: 'confirmed' });
    const d = await submit('asdfgh qwerty zxcvb');
    await review(d.complaint.complaint_id, { decision: 'referred' });
    await submit('street light out dark lamp');                              // e: pending, not exported
    const f = await submit('pothole street surface broken');
    const fReview = (await review(f.complaint.complaint_id, { decision: 'confirmed' })).latest_review.review_id;
    expect((await exclude(fReview, 'test data')).status).toBe(200);

    const res = await exportAs({ description: 'unit test' });
    expect(res.status).toBe(201);
    const m = res.body;
    expect(m).toMatchObject({ version_id: 'v001', description: 'unit test', records: 3, referred_not_exported: 1, duplicate_groups: 2, rows_in_duplicate_groups: 2 });
    expect(m.criteria).toEqual({ min_label_quality: 'single_review', blind_only: false, decisions: ['confirmed', 'corrected'], excluded_records: 'omitted', near_duplicate_jaccard: 0.8 });
    expect(m.created_at_utc).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/);
    expect(m).toMatchObject({ by_decision: { confirmed: 3 }, by_category: { 'Road Infrastructure': 3 }, override_rows: 0, blind_rows: 0, model_versions: ['linear_svm@2026-09-20T22:50:32+00:00'] });
    expect(m.note).toContain('Split any future training by duplicate_group');

    const bytes = readFileSync(m.file);
    expect(sha256(bytes)).toBe(m.sha256);
    const rows = rowsOf(m);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.decision))).toEqual(new Set(['confirmed']));
    expect(rows.every((r) => r.final_category !== '')).toBe(true);
    for (const col of ['predicted_category', 'final_category', 'model_version', 'threshold_used', 'confidence', 'reviewer_id']) expect(Object.keys(rows[0])).toContain(col);
    const group = Object.fromEntries(rows.map((r) => [r.complaint_id, r.duplicate_group]));
    expect(group[a.complaint.complaint_id]).toBe(group[b.complaint.complaint_id]);
    expect(group[c.complaint.complaint_id]).not.toBe(group[a.complaint.complaint_id]);
    expect(rows.find((r) => r.complaint_id === a.complaint.complaint_id)!.is_duplicate).toBe('True');
    expect(rows.find((r) => r.complaint_id === c.complaint.complaint_id)!.is_duplicate).toBe('False');
    expect(rows.find((r) => r.complaint_id === b.complaint.complaint_id)!.raw_text).toBe('  Garbage not collected bins waste  ');

    const members = await runtime.query('SELECT complaint_id, review_id, final_category, text_hash, duplicate_group FROM dataset_members WHERE version_id = $1', ['v001']);
    expect(members.rows.map((r) => `${r.complaint_id}|${r.review_id}|${r.final_category}|${r.text_hash}|${r.duplicate_group}`).sort())
      .toEqual(rows.map((r) => `${r.complaint_id}|${r.review_id}|${r.final_category}|${r.text_hash}|${r.duplicate_group}`).sort());

    const second = await exportAs({ description: 'again' });
    expect(second.body.version_id).toBe('v002');
    const listed = await t.http.get('/api/datasets').set('Authorization', t.bearer(admin));
    expect(listed.status).toBe(200);
    expect(listed.body.map((v: { version_id: string }) => v.version_id)).toEqual(['v002', 'v001']);
    expect(listed.body[1]).toMatchObject({ version_number: 1, description: 'unit test', record_count: 3, duplicate_groups: 2, sha256: m.sha256 });
    expect(listed.body[1]).not.toHaveProperty('file_path');
    e1 = { a: a.complaint.complaint_id, b: b.complaint.complaint_id, c: c.complaint.complaint_id, f: f.complaint.complaint_id, fReview, v001: m };
  });

  it('E2: min_label_quality, blind_only, the latest review wins, prediction fields from the reviewed prediction', async () => {
    const x = await submit('broken sidewalk tripping hazard school');
    const xReview = (await review(x.complaint.complaint_id, { decision: 'confirmed' })).latest_review.review_id;
    const y = await submit('elevator broken for a month');
    const yReview = (await review(y.complaint.complaint_id, { decision: 'confirmed' })).latest_review.review_id;
    expect((await setQuality(xReview, 'double_review')).status).toBe(200);
    expect((await setQuality(yReview, 'adjudicated')).status).toBe(200);
    const double = await exportAs({ min_label_quality: 'double_review' });
    expect(rowsOf(double.body).map((r) => r.complaint_id).sort()).toEqual([x.complaint.complaint_id, y.complaint.complaint_id].sort());
    const adjudicated = await exportAs({ min_label_quality: 'adjudicated' });
    expect(rowsOf(adjudicated.body).map((r) => r.complaint_id)).toEqual([y.complaint.complaint_id]);

    const blind = await submit('mold growing on bathroom ceiling');
    await t.http.post(`/api/complaints/${blind.complaint.complaint_id}/blind`).set('Authorization', t.bearer(admin)).send();
    await review(blind.complaint.complaint_id, { decision: 'blind_label', final_category: 'Building Maintenance' });
    const blindOnly = await exportAs({ blind_only: true });
    const blindRows = rowsOf(blindOnly.body);
    expect(blindRows.map((r) => r.complaint_id)).toEqual([blind.complaint.complaint_id]);
    expect(blindRows[0]).toMatchObject({ decision: 'corrected', final_category: 'Building Maintenance', suggestion_shown: 'False' });
    expect(blindOnly.body).toMatchObject({ blind_rows: 1, override_rows: 1, by_decision: { corrected: 1 } });

    const z = await submit('sewer backup basement smell');
    await review(z.complaint.complaint_id, { decision: 'confirmed' });
    const latest = (await review(z.complaint.complaint_id, { decision: 'corrected', final_category: 'Water & Sewer' }, reviewer2)).latest_review;
    // a newer prediction after the review: the export must use the prediction the review was made against
    await insertPrediction(runtime, z.complaint.complaint_id, {
      predicted_category: 'Parks & Grounds', predicted_department: 'Parks & Recreation Department', normalized_text: 'a newer different text',
      model_input_text: z.complaint.raw_text,
    });
    const all = rowsOf((await exportAs({})).body);
    const zRow = all.find((r) => r.complaint_id === z.complaint.complaint_id)!;
    expect(zRow).toMatchObject({ review_id: latest.review_id, decision: 'corrected', final_category: 'Water & Sewer', predicted_category: 'Road Infrastructure', normalized_text: 'sewer backup basement smell' });
    expect(all.some((r) => r.complaint_id === e1.f)).toBe(false);             // excluded stays out
  });

  it('E6 (test_second_review_is_appended_..., data-quality half): label quality and one-way exclusion', async () => {
    const rec = await submit('fire hydrant leaking onto street');
    const first = (await review(rec.complaint.complaint_id, { decision: 'confirmed' })).latest_review;
    await review(rec.complaint.complaint_id, { decision: 'corrected', final_category: 'Water & Sewer' }, reviewer2);

    const q = await setQuality(first.review_id, 'adjudicated');
    expect(q.status).toBe(200);
    expect(q.body).toMatchObject({ review_id: first.review_id, label_quality: 'adjudicated', decision: 'confirmed', excluded: false });
    const ex = await exclude(first.review_id, 'duplicate submission by tester');
    expect(ex.status).toBe(200);
    expect(ex.body).toMatchObject({ excluded: true, exclusion_reason: 'duplicate submission by tester', label_quality: 'adjudicated' });

    const stored = (await runtime.query('SELECT * FROM reviews WHERE review_id = $1', [first.review_id])).rows[0];
    expect(stored).toMatchObject({ decision: 'confirmed', final_category: first.final_category, final_department: first.final_department, reviewer_id: reviewer, label_quality: 'adjudicated', excluded: true });

    for (const blank of ['', '   ', '\n']) {
      const res = await exclude(first.review_id, blank);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(EXCLUSION_REASON_REQUIRED);
    }
    expect((await exclude(first.review_id, 'x'.repeat(501))).status).toBe(400);
    const twice = await exclude(first.review_id, 'again');
    expect(twice.status).toBe(409);
    expect(twice.body.message).toBe(ALREADY_EXCLUDED);
    expect((await setQuality(first.review_id, 'excellent')).status).toBe(400);
    expect((await setQuality(first.review_id, 'double_review', reviewer)).status).toBe(403);
    expect((await exclude(first.review_id, 'x', reviewer)).status).toBe(403);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await setQuality(unknown, 'double_review')).status).toBe(404);
    expect((await exclude(unknown, 'x')).status).toBe(404);
    expect((await t.http.patch(`/api/reviews/${first.review_id}/label-quality`).send({ label_quality: 'adjudicated' })).status).toBe(401);
  });

  it('E7: the download is checked against the stored SHA-256', async () => {
    const get = (path: string, actor: string | null = admin) => {
      const req = t.http.get(path);
      return actor ? req.set('Authorization', t.bearer(actor)) : req;
    };
    const res = await get('/api/datasets/v001/file');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="labelled_complaints_v001.csv"');
    expect(sha256(Buffer.from(res.text, 'utf8'))).toBe(e1.v001.sha256);
    const manifest = await get('/api/datasets/v001/manifest');
    expect(manifest.status).toBe(200);
    expect(manifest.body).toMatchObject({ version_id: 'v001', sha256: e1.v001.sha256, records: 3 });
    expect((await get('/api/datasets/v001/file', reviewer)).status).toBe(403);
    expect((await get('/api/datasets', reviewer)).status).toBe(403);
    expect((await get('/api/datasets/v001/file', null)).status).toBe(401);
    expect((await get('/api/datasets/v999/file')).status).toBe(404);
    expect((await get('/api/datasets/..%2F..%2Fsecret/file')).status).toBe(404);

    appendFileSync(e1.v001.file, 'x');
    const modified = await get('/api/datasets/v001/file');
    expect(modified.status).toBe(409);
    expect(modified.body.message).toBe(FILE_CHANGED);
    rmSync(e1.v001.file);
    expect((await get('/api/datasets/v001/file')).status).toBe(409);
  });

  it('E11: the manifest is served only when it matches its stored SHA-256; failures are audited without paths', async () => {
    const get = (path: string) => t.http.get(path).set('Authorization', t.bearer(admin));
    const failures = async (versionId: string) =>
      (await runtime.query("SELECT actor_user_id, details FROM audit_log WHERE action = 'dataset.integrity_failed' AND entity_id = $1 ORDER BY occurred_at_utc", [versionId])).rows;
    const fresh = (await exportAs({ description: 'manifest integrity' })).body;
    const manifestPath = fresh.file.replace(/\.csv$/, '.manifest.json');
    const stored = (await runtime.query('SELECT manifest_sha256 FROM dataset_versions WHERE version_id = $1', [fresh.version_id])).rows[0].manifest_sha256;
    expect(stored).toBe(sha256(readFileSync(manifestPath)));

    const valid = await get(`/api/datasets/${fresh.version_id}/manifest`);
    expect(valid.status).toBe(200);
    expect(valid.body).toEqual(fresh);
    expect(await failures(fresh.version_id)).toHaveLength(0);

    const original = readFileSync(manifestPath);
    writeFileSync(manifestPath, original.toString('utf8').replace('"records": ', '"records": 1'));   // tampered
    const modified = await get(`/api/datasets/${fresh.version_id}/manifest`);
    expect(modified.status).toBe(409);
    expect(modified.body.message).toBe(FILE_CHANGED);
    rmSync(manifestPath);
    const missing = await get(`/api/datasets/${fresh.version_id}/manifest`);
    expect(missing.status).toBe(409);
    writeFileSync(manifestPath, original);                                       // restored byte for byte: served again
    expect((await get(`/api/datasets/${fresh.version_id}/manifest`)).status).toBe(200);

    // a version recorded before migration 003 has no manifest hash: never served as if verified
    await owner.query('UPDATE dataset_versions SET manifest_sha256 = NULL WHERE version_id = $1', [fresh.version_id]);
    expect((await get(`/api/datasets/${fresh.version_id}/manifest`)).status).toBe(409);
    // the CSV of that version is unaffected
    expect((await get(`/api/datasets/${fresh.version_id}/file`)).status).toBe(200);

    const rows = await failures(fresh.version_id);
    expect(rows.map((r) => r.details)).toEqual([
      { file: 'manifest', reason: 'modified' }, { file: 'manifest', reason: 'missing' }, { file: 'manifest', reason: 'unverifiable' },
    ]);
    expect(rows.every((r) => r.actor_user_id === admin)).toBe(true);
    // CSV failures in E7 were audited too
    expect((await failures('v001')).map((r) => r.details)).toEqual([{ file: 'csv', reason: 'modified' }, { file: 'csv', reason: 'missing' }]);
    for (const body of [modified.body, missing.body]) expect(JSON.stringify(body)).not.toContain(t.exportsDir);
    const audited = (await runtime.query("SELECT details::text AS d FROM audit_log WHERE action = 'dataset.integrity_failed'")).rows.map((r) => r.d).join('');
    expect(audited).not.toContain(t.exportsDir.slice(0, 12));
    expect(audited).not.toMatch(/[A-Za-z]:\\\\|\.csv|\.json/);
  });

  it('E12: an export directory that cannot be created is a 503 naming no path, and records nothing', async () => {
    const blocker = join(tmpdir(), `crs-not-a-directory-${Date.now()}`);
    writeFileSync(blocker, 'a file where the export directory should be');
    const broken = await createTestApp(stub.baseUrl, join(blocker, 'exports'));
    try {
      const count = async () => (await runtime.query("SELECT (SELECT count(*) FROM dataset_versions)::int AS v, (SELECT count(*) FROM audit_log WHERE action = 'dataset.exported')::int AS a")).rows[0];
      const before = await count();
      const res = await broken.http.post('/api/datasets').set('Authorization', broken.bearer(admin)).send({});
      expect(res.status).toBe(503);
      expect(res.body.message).toBe('the export directory is not available; check EXPORTS_DIR on the server');
      expect(JSON.stringify(res.body)).not.toContain(blocker);
      expect(await count()).toEqual(before);
    } finally {
      await broken.close();
      rmSync(blocker, { force: true });
    }
  });

  it('E8: concurrent exports get consecutive version numbers', async () => {
    const before = (await runtime.query('SELECT max(version_number)::int AS n FROM dataset_versions')).rows[0].n as number;
    const [one, two] = await Promise.all([exportAs({ description: 'p1' }), exportAs({ description: 'p2' })]);
    expect([one.status, two.status]).toEqual([201, 201]);
    const numbers = [one.body.version_id, two.body.version_id].map((v: string) => Number(v.slice(1))).sort((p, q) => p - q);
    expect(numbers).toEqual([before + 1, before + 2]);
  });

  it('E9: one audit row per action with the right actor and entity, and no complaint text in any audit row', async () => {
    const exported = await runtime.query("SELECT actor_user_id, entity_type, entity_id, details FROM audit_log WHERE action = 'dataset.exported' AND entity_id = 'v001'");
    expect(exported.rows).toHaveLength(1);
    expect(exported.rows[0]).toMatchObject({ actor_user_id: admin, entity_type: 'dataset_version', details: { record_count: 3, duplicate_groups: 2, sha256: e1.v001.sha256 } });
    const excluded = await runtime.query("SELECT actor_user_id, entity_type, details FROM audit_log WHERE action = 'review.excluded' AND entity_id = $1", [e1.fReview]);
    expect(excluded.rows).toHaveLength(1);
    expect(excluded.rows[0]).toMatchObject({ actor_user_id: admin, entity_type: 'review', details: { complaint_id: e1.f, reason: 'test data' } });
    const quality = await runtime.query("SELECT details FROM audit_log WHERE action = 'review.label_quality_set'");
    expect(quality.rows.length).toBeGreaterThan(0);
    expect(quality.rows[0].details).toHaveProperty('from');
    expect(quality.rows[0].details).toHaveProperty('to');
    const allDetails = (await runtime.query('SELECT details::text AS d FROM audit_log')).rows.map((r) => r.d as string).join('\n');
    for (const text of texts) expect(allDetails).not.toContain(text.trim());
  });

  it('E10: the app pool is the runtime role, and exporting never calls the ML service', async () => {
    expect((await t.pool.query('SELECT current_user AS u')).rows[0].u).toBe('complaints');
    stub.reset();
    expect((await exportAs({})).status).toBe(201);
    expect(stub.requests).toHaveLength(0);
  });
});
