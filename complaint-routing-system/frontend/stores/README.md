# stores

`auth.ts` (Pinia) — token, expiry and user, persisted to sessionStorage under
one key (`crs.session`): each tab has its own session and closing it ends it;
never localStorage or cookies. `isLoggedIn` checks the expiry; `login`,
`logout`, `restore` (reads storage, then confirms with `GET /auth/me`; any
failure clears the session).
