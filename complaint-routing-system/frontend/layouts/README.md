# layouts

- `default.vue` — app bar with the system name, navigation filtered by role (Submit only when signed out: signed-in accounts monitor complaints and do not submit them; Review, History and Dashboard for reviewers and department admins (the department admin's reviewer page at `/admin` is not linked: offices have one account each); Complaints, History, Dashboard, Admin and Audit for the super administrator), the user menu (display name, role, Change password, Sign out) or "Sign in"; a drawer on small screens.
- `auth.vue` — a centred card for the login page.
