# complaints module

Submitted complaints stored exactly as typed, with channel, time and structured
fields kept beside the text (never appended to what the model sees).

| Endpoint | Actor | Behaviour |
|---|---|---|
| `POST /api/complaints` | optional | validate the text and the optional `location`, store the complaint (+ audit) in its own transaction, call the ML service with the raw text outside any transaction, run the E3 checks, store the prediction (+ audit); always 201 once stored, with `prediction_error` null or `{ reason, message }` (decision E2) and `replayed` (below) |
| `GET /api/complaints?status=pending\|reviewed\|referred\|all&limit=N` | reviewer, admin, superadmin | newest first; `limit` 1..500 (default 50); `referred` = the latest decision referred it (manual handling by the fallback department); the blind rule applies (reveal = false); filtered to the reviewer's department when scoped (below) |
| `GET /api/complaints/:id?reveal=1` | reviewer, admin | one record; 404 unknown, 400 malformed uuid, 403 outside a scoped reviewer's department; `reveal=1` (admin) shows a withheld prediction and, when something was withheld, audits `prediction.revealed` (`revealRecord`, `hasRevealed`) |
| `POST /api/complaints/:id/prediction` | reviewer, admin | retry, only when the complaint has no prediction (else 409); 503 when the ML service is unavailable, 502 when its answer is rejected; a prediction-less complaint belongs to the fallback department's reviewer |

**Department scope (step 6b).** A reviewer whose account carries
`department_name` sees only the complaints inside that department
(`ComplaintsRepository.scopeClause`): the latest prediction's
`predicted_department` is that department, or the latest review's
`final_department` is, or (fallback department only) the complaint has no
prediction. The same predicate guards `GET /:id`, the retry and the review
(`assertInScope`, 403 `complaint is not routed to your department`). Admins
and unscoped reviewers see everything. Scoping uses the department the
existing routing table already named on the prediction; nothing is dispatched.
Admins and superadmins supervise every department and never record decisions.

**Location (migration 005).** `location` is optional (null or absent: the
complaint is not about a specific place):
`{ latitude, longitude, source: 'gps' | 'map_pin', accuracy_m?, label? }`.
`location.ts` validates it before anything is stored (400 with a message per
field; the database CHECKs repeat the rules): coordinates in range, stored to
6 decimals; `accuracy_m` (0 < m ≤ 100000) only with `gps`, because a pin the
submitter placed or moved has no measured accuracy; `label`, the approximate
address the submitter confirmed, at most 300 characters and not verified. The
location is returned on the complaint (`complaint.location`), audited only as
`location_source` (never coordinates), never sent to the model and not part
of dataset exports.

**Safe retries (migration 005).** The client sends a random `submission_key`
(UUID) per complaint and repeats it on retries. A repeated request with the
same text and location returns the stored complaint with `replayed: true`
(nothing new is stored, no second ML call or audit row); the same key with
different content is 409 `submission_key was already used for a different
complaint`, so a key cannot be used to read someone else's complaint.

| File | Purpose |
|---|---|
| `complaints.service.ts` | the flow above (mirrors `service.submit`, `store.get_record`, `store.list_complaints`), `replay` |
| `complaints.repository.ts` | insert (`ON CONFLICT (submission_key) DO NOTHING`), `findById`, `findBySubmissionKey`, `isBlind`, `listIds` |
| `location.ts` | `parseLocation`, `sameLocation` (pure, unit-tested) |
| `record.ts` | `buildRecord`: the complaint record shape every complaint endpoint returns; the blind rule (`prediction_withheld`); `locationOf` |
| `dto.ts` | request validation (`text`, `channel` in web/mobile/api/test, `structured` object or null, `pii_flag`, `location`, `submission_key` UUID; unknown fields → 400) and the documented response models |

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
