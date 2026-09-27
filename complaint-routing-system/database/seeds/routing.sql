-- GENERATED from src/routing.py by complaint-routing-system/scripts/generate_seeds.py; do not edit by hand.
-- Regenerate when routing.py changes. Target tables are created by database/migrations/ (roadmap step 2).

-- One row per category: the department the ML repository's routing table assigns.
INSERT INTO category_routing (category_name, department_name) VALUES
  ('Building Maintenance', 'Facilities Maintenance Department'),
  ('Graffiti & Vandalism', 'Facilities Maintenance Department'),
  ('Noise & Disturbance', 'Police Department (Non-Emergency)'),
  ('Parking & Vehicles', 'Traffic & Parking Management'),
  ('Parks & Grounds', 'Parks & Recreation Department'),
  ('Public Health & Pests', 'Health & Safety Office'),
  ('Road Infrastructure', 'Public Works Department'),
  ('Street Lighting & Signals', 'Public Works Department'),
  ('Waste & Sanitation', 'Sanitation Department'),
  ('Water & Sewer', 'Water Services Department')
ON CONFLICT (category_name) DO UPDATE SET department_name = EXCLUDED.department_name;
-- Fallback for unknown / missing / low-confidence categories: Needs Manual Review
