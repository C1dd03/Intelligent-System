# pages/complaints

`new.vue` (public, signed out) — the submit form, in four steps. Complaints
come from the public: a signed-in account (reviewer, department admin, super administrator)
sees a note instead of the form (`signed-in-note`), with a link to its queue,
and the backend refuses a signed-in submission too (403).

1. **Describe** — guidance (what, where, since when; no personal details you
   do not want staff to see; not an emergency service), a live "N / 5000
   characters" counter in code points; Continue is disabled when the text is
   blank or over the limit. The text is sent exactly as typed, `channel: web`.
2. **Location** — "Use my current location" (the browser asks for permission
   only now; `composables/useGeolocation.ts`), "Pin it on the map"
   (`components/location/LocationMap.vue`: click or tap, drag, or the keyboard
   way: arrow keys, then "Place pin at map centre"), or "Not about a specific
   place". A refused, unavailable, timed-out or insecure-page GPS request is
   explained and offers the pin. Place search goes through the backend and
   runs only when Search is pressed. Moving a GPS marker makes it a pin
   without accuracy.
3. **Confirm** — read-only map, how the location was given, the approximate
   address from the backend lookup (a failed lookup says so and keeps the
   coordinates), the coordinates, and the accuracy for an unmoved GPS fix only.
   "Confirm location" or "Change location".
4. **Submit** — the text and location once more, then "Submit complaint". A
   `submission_key` is created per complaint content and repeated on retries,
   so a double click or a retry after a lost answer stores one complaint.

The receipt shows the reference, the time and the location, and explains that
a staff member checks the suggested category and decides the department. No
category, department or confidence is shown to the public (decision G4).
