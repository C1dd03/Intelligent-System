# pages/admin

`index.vue` (super administrator only) — three tabs: **Users** (list with role
labels and offices; "Create office admin" with a required office and
client-side rules mirroring the backend; edit display name, role, active and
office, with your own role and active controls disabled; reset password),
**Departments & routing** (read-only; generated from the ML repository's
routing configuration) and **Datasets** (step 6:
`components/datasets/DatasetsPanel.vue` — random blind-labelling sample,
versioned export, versions with a hash-checked CSV download).

Complainants need no account, so no public-user account is created. Older
administrator and public-user accounts stay editable so they can be
deactivated or turned into office admins (role Office admin plus an office).
Other super administrator accounts are never editable here (command-line tool
only). The backend enforces the same rules.