# composables

Structure phase: empty on purpose.

Purpose: reusable logic: useApi (backend calls only), useAuth, usePagination.

Boundary: the frontend calls the NestJS backend only; it never calls the ML service or the database.
