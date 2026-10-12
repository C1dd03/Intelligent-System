# pages/admin

`index.vue` (admin) — three tabs: **Users** (list; create with client-side rules
mirroring the backend; edit display name, role and active, with the current
admin's own role and active controls disabled; reset password),
**Departments & routing** (read-only; generated from the ML repository's
routing configuration) and **Datasets** (step 6: `components/datasets/DatasetsPanel.vue`
— random blind-labelling sample, versioned export, versions with a hash-checked
CSV download).
