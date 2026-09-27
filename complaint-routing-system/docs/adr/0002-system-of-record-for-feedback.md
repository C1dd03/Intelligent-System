# ADR 0002 — System of record for complaints, predictions and reviews

**Status:** Accepted (2026-09-27) — option 1

## Context

The ML repository already contains a working feedback-capture implementation
(`src/feedback/`: SQLite store, service, stdlib HTTP API, versioned export,
18 tests) that defines the record semantics: prediction rows immutable, review
rows append-only with immutable decision columns, corrections routed by
`routing.route`, blind labelling, duplicate-grouped exports. The application
architecture places complaints, predictions and reviews in PostgreSQL behind
the NestJS backend.

## Options

1. **PostgreSQL is the system of record; the Python store is the reference
   implementation and test oracle.** The migrations reproduce
   `src/feedback/schema.py` (triggers included); backend tests assert the same
   behaviours the 18 Python tests assert; `contracts/*.schema.json` is the
   shared shape.
2. The Python store remains the only store and the backend calls it over HTTP.
   Simpler now, but two services own persistence and the SQLite prototype was
   never meant for concurrent multi-user use.
3. Retire the Python store entirely. Loses the tested reference and the export
   tooling.

## Decision

Option 1: PostgreSQL behind the NestJS backend is the system of record; the
Python store in `src/feedback/` is the reference implementation and the test
oracle for the record rules.

## Consequences (option 1)

The ML service stays prediction-only; the backend owns persistence; the Python
store remains for local research use and as the specification of the record
rules.
