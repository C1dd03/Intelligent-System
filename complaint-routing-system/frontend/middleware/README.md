# middleware

`auth.global.ts` — every page declares `definePageMeta({ access })`: `public`,
`user`, or a list of roles. Logged-out users on protected pages go to
`/login?redirect=...`; a disallowed role gets the 403 view ("You don't have
access to this page."). On first load it restores the session from
sessionStorage. The backend enforces the same rules itself; this only shapes
the navigation.
