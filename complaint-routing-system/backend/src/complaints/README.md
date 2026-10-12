# complaints module

Submitted complaints stored exactly as typed, with channel, time and structured
fields kept beside the text (never appended to what the model sees).

| Endpoint | Actor | Behaviour |
|---|---|---|
| `POST /api/complaints` | optional | validate the text, store the complaint (+ audit) in its own transaction, call the ML service with the raw text outside any transaction, run the E3 checks, store the prediction (+ audit); always 201 once stored, with `prediction_error` null or `{ reason, message }` (decision E2) |
| `GET /api/complaints?status=pending\|reviewed\|all&limit=N` | none | newest first; `limit` 1..500 (default 50); the blind rule applies (reveal = false) |
| `GET /api/complaints/:id?reveal=1` | none | one record; 404 unknown, 400 malformed uuid; `reveal=1` (admin) shows a withheld prediction and, when something was withheld, audits `prediction.revealed` so that admin's later review records `suggestion_shown = true` (`revealRecord`, `hasRevealed`) |
| `POST /api/complaints/:id/prediction` | reviewer, admin | retry, only when the complaint has no prediction (else 409); 503 when the ML service is unavailable, 502 when its answer is rejected |

| File | Purpose |
|---|---|
| `complaints.service.ts` | the flow above (mirrors `service.submit`, `store.get_record`, `store.list_complaints`) |
| `complaints.repository.ts` | insert, `findById`, `isBlind`, `listIds` |
| `record.ts` | `buildRecord`: the complaint record shape every complaint endpoint returns; the blind rule (`prediction_withheld`) |
| `dto.ts` | request validation (`text`, `channel` in web/mobile/api/test, `structured` object or null, `pii_flag`; unknown fields → 400) and the documented response models |

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
