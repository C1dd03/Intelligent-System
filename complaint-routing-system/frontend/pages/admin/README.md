# pages/admin

`index.vue` (admin and superadmin) — three tabs: **Users** (list with role
labels; create with client-side rules mirroring the backend; edit display
name, role and active, with your own role and active controls disabled; reset
password), **Departments & routing** (read-only; generated from the ML
repository's routing configuration) and **Datasets** (step 6:
`components/datasets/DatasetsPanel.vue` — random blind-labelling sample,
versioned export, versions with a hash-checked CSV download).

The Users tab offers only what the signed-in role may do (`utils/policy.ts`):
an admin creates and edits public users and reviewers, a superadmin also
administrators; accounts the actor cannot manage show why instead of Edit and
Reset password, and superadmin accounts are never editable here (command-line
tool only). The backend enforces the same rules.
