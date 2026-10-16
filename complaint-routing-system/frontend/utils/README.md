# utils

Pure functions, unit-tested:

- `text.ts` — `codePointLength`, `isBlank`, `excerpt`, `MAX_COMPLAINT_TEXT_CHARS = 5000` (must equal the backend constant).
- `confidence.ts` — `describeConfidence`: "Calibrated confidence" / "Confidence" as a percentage, "Decision margin (not a probability)" as a raw number, "No confidence available" otherwise; a null value is always "—".
- `errors.ts` — `toApiError`: `{ status, messages[] }` from a string or array message; status 0 with "Cannot reach the backend at <apiBase>. Is it running?" for a network failure.
- `format.ts` — local-time dates with the ISO UTC title, reviewer and decision labels.
- `policy.ts` — client-side mirrors of the username, display-name and password rules (the backend's messages still win); the roles and their labels (Public user, Department reviewer, Administrator, Super administrator), `roleSatisfies` (a superadmin passes admin pages), `isAdministrator`, `manageableRoles` / `manageProblem` (who may manage whom, as `src/users/account-rules.ts`).
- `location.ts` — the complaint location on the client: coordinate checks, the configured map centre, longitude wrap, formatting (coordinates to 6 decimals, accuracy, OpenStreetMap link), `toSubmitLocation` (accuracy for an unmoved GPS fix only, the address only when the lookup found one), the GPS problem messages, and `newSubmissionKey` (UUID v4, also on non-https pages).
