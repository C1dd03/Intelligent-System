import type { Client } from 'pg';

import {
  ARTIFACT_SHA256, CORRECTED_TO_WASTE, expectRejected, insertComplaint, insertPrediction, insertReview, insertUser, ownerClient,
  REFERRED, resetTestDatabase, runtimeClient, seedCase,
} from './support';

const CHECK = /violates check constraint|invalid input syntax/;
const FK = /violates foreign key constraint/;
const UNIQUE = /duplicate key value violates unique constraint/;

describe('constraints (as the runtime role; every case must be rejected)', () => {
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

  it('C1: complaints need non-blank text and a known channel', async () => {
    const insert = 'INSERT INTO complaints (channel, raw_text) VALUES ($1, $2)';
    await expectRejected(runtime, insert, ['web', ''], CHECK);
    await expectRejected(runtime, insert, ['web', '   \n\t'], CHECK);
    await expectRejected(runtime, insert, ['fax', 'a pothole'], CHECK);
  });

  it('C2: predictions enforce ranges, hash format, confidence type and references', async () => {
    const complaintId = await insertComplaint(runtime);
    const attempt = (overrides: Record<string, unknown>, pattern: RegExp) =>
      expect(insertPrediction(runtime, complaintId, overrides)).rejects.toThrow(pattern);

    await attempt({ confidence: 1.5 }, CHECK);
    await attempt({ confidence: -0.1 }, CHECK);
    await attempt({ threshold_used: 2 }, CHECK);
    await attempt({ model_artifact_sha256: 'EFF6B4DE' }, CHECK);
    await attempt({ model_artifact_sha256: ARTIFACT_SHA256.toUpperCase() }, CHECK);
    await attempt({ model_artifact_sha256: `${ARTIFACT_SHA256}00` }, CHECK);
    await attempt({ confidence_type: 'foo' }, CHECK);
    await attempt({ predicted_category: 'Unknown Category' }, FK);
    await attempt({ predicted_department: 'Unknown Department' }, FK);
    await expect(insertPrediction(runtime, '00000000-0000-0000-0000-000000000000')).rejects.toThrow(FK);
  });

  it('C3: reviews enforce the decision rules, flags, exclusion reason and references', async () => {
    const { complaintId, predictionId, reviewerId } = await seedCase(runtime);
    const attempt = (overrides: Record<string, unknown>, pattern: RegExp, reviewer = reviewerId, prediction = predictionId) =>
      expect(insertReview(runtime, complaintId, prediction, reviewer, overrides)).rejects.toThrow(pattern);

    await attempt({ decision: 'approved' }, CHECK);
    await attempt({ label_quality: 'gold' }, CHECK);
    await attempt({ ...REFERRED, final_category: 'Road Infrastructure' }, CHECK);                 // referred with a category
    await attempt({ final_category: null }, CHECK);                                                // confirmed without a category
    await attempt({ ...CORRECTED_TO_WASTE, final_category: null }, CHECK);                         // corrected without a category
    await attempt({ override: true }, CHECK);                                                      // override without a changed flag
    await attempt({ ...CORRECTED_TO_WASTE, override: false }, CHECK);                              // changed flags without override
    await attempt({ category_changed: true, override: true }, CHECK);                              // confirmed with category_changed
    await attempt({ ...CORRECTED_TO_WASTE, category_changed: false, department_changed: true }, CHECK); // corrected without category_changed
    await attempt({ excluded: true, exclusion_reason: null }, CHECK);
    await attempt({ excluded: true, exclusion_reason: '   ' }, CHECK);
    await attempt({}, FK, '00000000-0000-0000-0000-000000000000');                                 // reviewer is not a user

    const otherComplaint = await insertComplaint(runtime, 'loud music from the next building every night');
    const otherPrediction = await insertPrediction(runtime, otherComplaint, {
      predicted_category: 'Noise & Disturbance', predicted_department: 'Police Department (Non-Emergency)', confidence: 0.9983,
    });
    await attempt({}, FK, reviewerId, otherPrediction);                                            // prediction of a different complaint

    const { rows } = await runtime.query('SELECT count(*)::int AS n FROM reviews WHERE complaint_id = $1', [complaintId]);
    expect(rows[0].n).toBe(0);
  });

  it('C4: users need a known role and a unique, non-blank username', async () => {
    const insert = 'INSERT INTO users (username, display_name, role) VALUES ($1, $2, $3)';
    await expectRejected(runtime, insert, ['root', 'Root', 'superuser'], CHECK);
    await runtime.query(insert, ['dup_user', 'Dup', 'reviewer']);
    await expectRejected(runtime, insert, ['dup_user', 'Dup 2', 'reviewer'], UNIQUE);
    await expectRejected(runtime, insert, ['   ', 'Blank', 'reviewer'], CHECK);
    await insertUser(runtime, 'submitter'); // control: a valid user still inserts
  });

  it('C5: dataset versions are unique by number and members reference known categories', async () => {
    const version = `INSERT INTO dataset_versions (version_id, version_number, criteria_json, record_count, duplicate_groups, file_path, sha256)
                     VALUES ($1, $2, '{}', 0, 0, 'exports/x.csv', repeat('a', 64))`;
    await runtime.query(version, ['v001', 1]);
    await expectRejected(runtime, version, ['v002', 1], UNIQUE);

    const { complaintId, predictionId, reviewerId } = await seedCase(runtime);
    const reviewId = await insertReview(runtime, complaintId, predictionId, reviewerId);
    await expectRejected(
      runtime,
      `INSERT INTO dataset_members (version_id, complaint_id, review_id, final_category, text_hash, duplicate_group)
       VALUES ('v001', $1, $2, 'Not A Category', repeat('b', 64), 'g1')`,
      [complaintId, reviewId],
      FK,
    );
  });
});
