# composables

- `useApi.ts` — the only place the frontend talks to the backend: `$fetch` with `runtimeConfig.public.apiBase`, the bearer token when logged in, errors normalised to `ApiError`; a 401 on any call except `/auth/login` ends the session and redirects to `/login?reason=expired`. Every endpoint is a typed function here.
- `useCategories.ts` — categories (with the department each routes to) and departments (with the fallback), loaded once per session; `departmentFor(category)`. Display only: the backend decides the department.
