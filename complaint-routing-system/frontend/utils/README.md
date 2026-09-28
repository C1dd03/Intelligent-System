# utils

Pure functions, unit-tested:

- `text.ts` — `codePointLength`, `isBlank`, `excerpt`, `MAX_COMPLAINT_TEXT_CHARS = 5000` (must equal the backend constant).
- `confidence.ts` — `describeConfidence`: "Calibrated confidence" / "Confidence" as a percentage, "Decision margin (not a probability)" as a raw number, "No confidence available" otherwise; a null value is always "—".
- `errors.ts` — `toApiError`: `{ status, messages[] }` from a string or array message; status 0 with "Cannot reach the backend at <apiBase>. Is it running?" for a network failure.
- `format.ts` — local-time dates with the ISO UTC title, reviewer and decision labels.
- `policy.ts` — client-side mirrors of the username, display-name and password rules (the backend's messages still win).
