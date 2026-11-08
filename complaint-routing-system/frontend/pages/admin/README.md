# pages/admin

`index.vue` (super administrator and department admin).

**Super administrator ("Administration", nav "Admin")** — three tabs:
**Users** (list with role labels and offices; "Create account" offering
Department admin and Reviewer, with a required office and client-side rules
mirroring the backend; edit display name, role, active and office, with your
own role and active controls disabled; reset password), **Departments &
routing** (read-only; generated from the ML repository's routing
configuration) and **Datasets** (step 6:
`components/datasets/DatasetsPanel.vue` — random blind-labelling sample,
versioned export, versions with a hash-checked CSV download).

**Department admin ("Reviewers")** — reachable at `/admin` but not linked
from the navigation (offices have one account each, no reviewers); the
accounts of their own office only
(the backend lists no others), with the office named under the heading; no
create button (only the super administrator creates accounts, for now); the
office's existing reviewers can be renamed, reset and deactivated, but a
deactivated one cannot be switched back on ("Only the super administrator can
reactivate an account."); other department admins show "Managed by the super
administrator."; the own account offers the display name and password only.
No Departments or Datasets tabs.

Complainants need no account, so no public-user account is created. Older
administrator and public-user accounts stay editable by the super
administrator so they can be deactivated or turned into reviewers or
department admins (plus an office). Other super administrator accounts are
never editable here (command-line tool only). The backend enforces the same
rules.
