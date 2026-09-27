# middleware

Structure phase: empty on purpose.

Purpose: route guards (auth, role) -- call the backend, never the ML service.

Boundary: the frontend calls the NestJS backend only; it never calls the ML service or the database.
