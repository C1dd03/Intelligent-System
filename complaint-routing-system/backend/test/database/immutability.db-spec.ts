import type { Client } from 'pg';

import {
  CORRECTED_TO_WASTE, expectRejected, insertReview, insertUser, ownerClient, resetTestDatabase, runtimeClient, seedCase,
} from './support';

describe('immutability triggers (as the owner, so the triggers themselves are proven)', () => {
  let owner: Client;
  let runtime: Client;

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
  });

  afterAll(async () => {
    await runtime.end();
    await owner.end();
  });

  it('I1 (test_prediction_rows_cannot_be_updated_or_deleted): predictions reject UPDATE, DELETE and TRUNCATE', async () => {
    const { predictionId } = await seedCase(owner);
    const before = (await owner.query('SELECT * FROM predictions WHERE prediction_id = $1', [predictionId])).rows[0];

    await expectRejected(owner, "UPDATE predictions SET predicted_category = 'Waste & Sanitation' WHERE prediction_id = $1", [predictionId], /predictions are immutable/);
    await expectRejected(owner, 'UPDATE predictions SET latency_ms = 1 WHERE prediction_id = $1', [predictionId], /predictions are immutable/);
    await expectRejected(owner, 'DELETE FROM predictions WHERE prediction_id = $1', [predictionId], /predictions are immutable/);
    await expectRejected(owner, 'TRUNCATE predictions CASCADE', [], /predictions are immutable/);

    const after = (await owner.query('SELECT * FROM predictions WHERE prediction_id = $1', [predictionId])).rows[0];
    expect(after).toEqual(before);
  });

  it('I2 (test_second_review_is_appended_and_decisions_are_immutable): reviews append; decisions never change', async () => {
    const { complaintId, predictionId, reviewerId } = await seedCase(owner);
    const first = await insertReview(owner, complaintId, predictionId, reviewerId);
    const second = await insertReview(owner, complaintId, predictionId, reviewerId, CORRECTED_TO_WASTE);
    const stored = await owner.query('SELECT review_id, decision FROM reviews WHERE complaint_id = $1 ORDER BY created_at_utc, review_id', [complaintId]);
    expect(stored.rows).toHaveLength(2);
    expect(stored.rows.map((r) => r.review_id).sort()).toEqual([first, second].sort());

    const immutable = /review decisions are immutable; add a new review/;
    await expectRejected(owner, "UPDATE reviews SET decision = 'referred' WHERE review_id = $1", [first], immutable);
    await expectRejected(owner, "UPDATE reviews SET final_category = 'Water & Sewer' WHERE review_id = $1", [first], immutable);
    const otherReviewer = await insertUser(owner, 'admin');
    await expectRejected(owner, 'UPDATE reviews SET reviewer_id = $2 WHERE review_id = $1', [first, otherReviewer], immutable);

    await expectRejected(owner, 'DELETE FROM reviews WHERE review_id = $1', [first], /reviews are append-only/);
    await expectRejected(owner, 'TRUNCATE reviews CASCADE', [], /reviews are append-only/);

    const decision = await owner.query('SELECT decision, final_category FROM reviews WHERE review_id = $1', [first]);
    expect(decision.rows[0]).toEqual({ decision: 'confirmed', final_category: 'Road Infrastructure' });
  });

  it('I3: the runtime role can update label_quality, excluded and exclusion_reason', async () => {
    const { complaintId, predictionId, reviewerId } = await seedCase(runtime);
    const reviewId = await insertReview(runtime, complaintId, predictionId, reviewerId);

    await runtime.query("UPDATE reviews SET label_quality = 'double_review' WHERE review_id = $1", [reviewId]);
    await runtime.query("UPDATE reviews SET excluded = true, exclusion_reason = 'test data' WHERE review_id = $1", [reviewId]);

    const { rows } = await runtime.query('SELECT label_quality, excluded, exclusion_reason, decision FROM reviews WHERE review_id = $1', [reviewId]);
    expect(rows[0]).toEqual({ label_quality: 'double_review', excluded: true, exclusion_reason: 'test data', decision: 'confirmed' });
  });

  it('I4: audit_log accepts inserts from the runtime role and rejects UPDATE, DELETE and TRUNCATE', async () => {
    const actor = await insertUser(runtime, 'admin');
    const { rows } = await runtime.query(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES ($1, 'review.created', 'review', 'r-1', '{\"decision\":\"confirmed\"}') RETURNING audit_id",
      [actor],
    );
    const auditId = rows[0].audit_id;
    const appendOnly = /audit log is append-only/;
    await expectRejected(owner, "UPDATE audit_log SET action = 'tampered' WHERE audit_id = $1", [auditId], appendOnly);
    await expectRejected(owner, 'DELETE FROM audit_log WHERE audit_id = $1', [auditId], appendOnly);
    await expectRejected(owner, 'TRUNCATE audit_log', [], appendOnly);
    const kept = await owner.query('SELECT action FROM audit_log WHERE audit_id = $1', [auditId]);
    expect(kept.rows[0].action).toBe('review.created');
  });
});
