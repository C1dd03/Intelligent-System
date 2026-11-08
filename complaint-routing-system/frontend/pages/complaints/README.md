# pages/complaints

`new.vue` (public, signed out) — the submit form, in four steps. Complaints
come from the public: a signed-in account (reviewer, department admin, super administrator)
sees a note instead of the form (`signed-in-note`), with a link to its queue,
and the backend refuses a signed-in submission too (403).

From 960px the steps are a rail beside the content, below that a row above
it. Each step sits in one panel; a step change moves focus to the new heading
and scrolls to the top.

1. **Describe** — the emergency notice, tips (what, where, no personal details
   you do not want staff to see), a live "N / 5000 characters" counter in code
   points; Continue is disabled when the text is blank or over the limit, and
   a message says why (over the limit, by how many characters). The text is
   sent exactly as typed, `channel: web`.
2. **Location** — three rows: "Use my current location" (the browser asks for
   permission only now; `composables/useGeolocation.ts`), "Pin it on the map"
   (`components/location/LocationMap.vue`: click or tap, drag, or the keyboard
   way: arrow keys, then "Place pin at map centre"), or "Not about a specific
   place". A refused, unavailable, timed-out or insecure-page GPS request is
   explained and offers the pin. After an unmoved GPS fix the person is asked
   to check that the pin marks the problem. Place search goes through the
   backend and runs only when Search is pressed. Moving a GPS marker makes it
   a pin without accuracy.
3. **Confirm** — read-only map, the approximate address from the backend
   lookup (a failed lookup says so and keeps the coordinates), how the location
   was given, the accuracy for an unmoved GPS fix only, and the coordinates.
   "Confirm location" or "Change location".
4. **Submit** — the text and location once more, each with a "Change" button
   back to its step, then "Submit complaint". A `submission_key` is created per
   complaint content and repeated on retries, so a double click or a retry
   after a lost answer stores one complaint.

The receipt shows the reference (with "Copy reference" where the browser
offers a clipboard), the time and the location, says what happens next (the
system suggests an office; staff can accept it, pass it to another office or
decline it) and that the website does not show a complaint's progress. No
category, office or confidence is shown to the public (decision G4).
