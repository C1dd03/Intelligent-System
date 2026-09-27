-- GENERATED from src/routing.py by complaint-routing-system/scripts/generate_seeds.py; do not edit by hand.
-- Regenerate when routing.py changes. Target tables are created by database/migrations/ (roadmap step 2).

INSERT INTO departments (name, contact_email, is_fallback) VALUES
  ('Facilities Maintenance Department', 'facilities@example.org', FALSE),
  ('Health & Safety Office', 'healthsafety@example.org', FALSE),
  ('Needs Manual Review', 'servicedesk@example.org', TRUE),
  ('Parks & Recreation Department', 'parks@example.org', FALSE),
  ('Police Department (Non-Emergency)', 'police-nonemergency@example.org', FALSE),
  ('Public Works Department', 'publicworks@example.org', FALSE),
  ('Sanitation Department', 'sanitation@example.org', FALSE),
  ('Traffic & Parking Management', 'parking@example.org', FALSE),
  ('Water Services Department', 'water@example.org', FALSE)
ON CONFLICT (name) DO NOTHING;
