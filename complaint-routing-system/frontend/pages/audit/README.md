# pages/audit

`index.vue` (superadmin only) — the audit trail (`GET /api/audit`): newest
first, time, account, action, entity and details. Filter by an exact action
(suggestions offered) or entity id; "Load older" pages back by the last
`audit_id`. Read-only: entries cannot be changed or deleted, and they never
contain complaint text or password material.
