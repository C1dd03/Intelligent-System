-- 005_complaint_location.sql  (complaint location and duplicate-submission protection)
--
-- Where the problem is, chosen by the submitter with the browser's location
-- (GPS) or a pin on the map, and confirmed before submitting. All optional: a
-- complaint that is not about a physical place has no location.
--
--   location_lat, location_lng  WGS84 degrees; both present or both absent
--   location_source             'gps'      the device position, not moved
--                               'map_pin'  placed or moved on the map by the submitter
--   location_accuracy_m         the browser's reported accuracy radius in metres;
--                               only for 'gps' (a moved pin has no measured accuracy)
--   location_label              the approximate address shown to and confirmed by
--                               the submitter (OpenStreetMap lookup); not verified
--   submission_key              random id the submitting browser sends once per
--                               complaint; a repeated request with the same key
--                               returns the stored complaint instead of a new one
--
-- The location is never sent to the model (the model input stays raw_text) and is
-- not part of dataset exports (labelled_records selects explicit columns). The
-- runtime role's table-level INSERT and SELECT cover the new columns; it still
-- cannot UPDATE or DELETE complaints.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

ALTER TABLE complaints
    ADD COLUMN location_lat        double precision NULL CHECK (location_lat BETWEEN -90 AND 90),
    ADD COLUMN location_lng        double precision NULL CHECK (location_lng BETWEEN -180 AND 180),
    ADD COLUMN location_source     text NULL CHECK (location_source IN ('gps', 'map_pin')),
    ADD COLUMN location_accuracy_m double precision NULL CHECK (location_accuracy_m > 0 AND location_accuracy_m <= 100000),
    ADD COLUMN location_label      text NULL CHECK (location_label ~ '\S' AND char_length(location_label) <= 300),
    ADD COLUMN submission_key      uuid NULL UNIQUE;

ALTER TABLE complaints ADD CONSTRAINT complaints_location_complete CHECK (
    (location_lat IS NULL) = (location_lng IS NULL)
    AND (location_source IS NULL) = (location_lat IS NULL)
    AND (location_accuracy_m IS NULL OR location_source = 'gps')
    AND (location_label IS NULL OR location_lat IS NOT NULL)
);
