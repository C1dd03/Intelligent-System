# Demo script

For the presenter. About 10 minutes. Starting and fixing the system:
`OPERATIONS.md`. The data entered beforehand: `DEMO_DATA_PLAN.md`.

## Before the demo

- Start PostgreSQL, the ML service, the backend and the frontend in that order
  (`OPERATIONS.md`, section 2). If `ml\start.ps1` stops with "An Application
  Control policy has blocked this file", run it again, up to three times.
- Check http://127.0.0.1:3002/api/ready: `"status":"ready"` and
  `"matches_manifest":true`.
- Have the passwords ready for `super.admin`, `publicworks.admin`,
  `servicedesk.admin` and `healthsafety.admin`.
- Sign each account in from its own new tab. The sign-in lives in the tab, and
  "Duplicate tab" copies it. Keep one more tab signed out for the public form.
- The demo data is entered, and the three live items of `DEMO_DATA_PLAN.md`
  are waiting. Do not decide them beforehand.

## The demo

| # | Show | Where | Point to make |
|---|---|---|---|
| 1 | Model health | http://127.0.0.1:8000/health, then http://127.0.0.1:3002/api/ready | The ML service reports the model version, the artifact hash and the 0.65 threshold. The backend is ready only when that hash matches the manifest. |
| 2 | A resident submits | Signed-out tab → **Submit**: "Deep pothole right at the bus stop on Fordham Rd near the Grand Concourse, the buses swerve into the next lane to avoid it." Pin it on the map. | No account is needed. The receipt shows a reference and the location, not the model's suggestion. |
| 3 | The office queue, **approve** | `publicworks.admin` → **Review** → open the new complaint | The text exactly as typed, the map, the suggestion (Road Infrastructure) and its confidence. Approve: only Public Works categories are offered. |
| 4 | Manual review, **forward** | `servicedesk.admin` → the pigeon complaint (confidence 0.53) | It is below 0.65, so the Needs Manual Review office gets it. Forward it to the Health & Safety Office with a note. In the `healthsafety.admin` tab it now shows "Forwarded here". |
| 5 | **Reject** | `servicedesk.admin` → "hi this is a test of the new website please ignore" | A reason is required. It moves to **Rejected**, stays on record and is never used as training data. |
| 6 | History | `publicworks.admin` → **History** | The model's suggestion beside the office's decision. |
| 7 | The super administrator | `super.admin` → **Dashboard**, **Complaints**, **Audit** | Figures for every office, a read-only view of every complaint, and an audit trail with the submission, the forward, the approval and the rejection just made. |
| 8 | Close | (no screen) | The limitations below. |

Decisions are permanent: a saved decision cannot be edited or deleted, only
followed by a newer one.

## State openly

- The model was evaluated on a synthetic resident-style benchmark, not on
  real complaints. Roadmap step 7 waits for real labels.
- Nothing is routed automatically. A person decides every complaint.
- High confidence can still be wrong. The model classifies "testing testing
  does this thing even work lol" as Building Maintenance at 0.92, which is why
  an office decides.
- Dashboard figures mix two model versions around 2 December 2026 (see
  "Model versions seen").
- The frontend has nine open npm audit findings (1 high, 8 moderate), all in
  Nuxt 3 tooling and fixable only by a major upgrade. The backend has none since
  the NestJS 12 upgrade.
- Eight open issues are documented in the app README, "Remaining security
  issues", among them no forced password change at first sign-in and no token
  revocation on a password change.

## If something goes wrong

- **ML service down.** The complaint is still saved and shows "No prediction
  yet". Restart the service, then use **Retry classification**.
- **Sign-in refused.** Five failures in 15 minutes block that username for up
  to 15 minutes. Use another account, or have `super.admin` reset the password
  under Admin → Users.
- **Blank page or a network error.** Check the backend window, then
  `/api/ready`.
