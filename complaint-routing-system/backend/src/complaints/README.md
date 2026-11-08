# complaints module

Submitted complaints stored exactly as typed, with channel, time and structured
fields kept beside the text (never appended to what the model sees).

| Endpoint | Actor | Behaviour |
|---|---|---|
| `POST /api/complaints` | none (signed out) | a signed-in caller gets 403 (`SIGNED_IN_DO_NOT_SUBMIT`: signed-in accounts monitor complaints and do not submit them) and an invalid token 401, before anything is stored or sent to the model; otherwise validate the text and the optional `location`, store the complaint (+ audit) in its own transaction, call the ML service with the raw text outside any transaction, run the E3 checks, store the prediction (+ audit); always 201 once stored, with `prediction_error` null or `{ reason, message }` (decision E2) and `replayed` (below) |
| `GET /api/complaints?status=pending\|reviewed\|referred\|rejected\|all&limit=N` | reviewer, department admin, superadmin | newest first; `limit` 1..500 (default 50); `pending` = waiting for an office (no review yet, or forwarded), for a reviewer or department admin only the complaints with their office now; `reviewed` = decided; `referred` / `rejected` = the latest decision; the blind rule applies (reveal = false) |
| `GET /api/complaints/:id?reveal=1` | reviewer, department admin, superadmin | one record; 404 unknown, 400 malformed uuid, 403 when it was never routed or forwarded to the reviewer's or department admin's office; `reveal=1` (superadmin) shows a withheld prediction and, when something was withheld, audits `prediction.revealed` (`revealRecord`, `hasRevealed`) |
| `POST /api/complaints/:id/prediction` | reviewer, department admin, superadmin | retry, only when the complaint has no prediction (else 409); 503 when the ML service is unavailable, 502 when its answer is rejected; a prediction-less complaint belongs to the fallback office |

**Offices (step 6b, office workflow).** A reviewer's or department admin's account carries
`department_name`, their office. The office SEES every complaint routed or
forwarded to it (`ComplaintsRepository.scopeClause`: the latest prediction
named it, or any review sent it there, or — fallback office only — the
complaint has no prediction); `GET /:id` and the retry use this
(`assertInScope`, 403 `complaint is not routed to your department`). The
office DECIDES only the complaints that are with it now: the current office is
the latest review's `final_department`, else the latest prediction's
`predicted_department` (`isCurrentOffice`, `assertCanDecide`, 403
`this complaint is now with <office>; only that office can decide it`); its
pending queue is exactly those. The super administrator and reviewers and department admins
without an office (older accounts) see everything; the super administrator
never decides. Scoping uses the department the existing routing table already
named on the prediction; nothing is dispatched automatically.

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
