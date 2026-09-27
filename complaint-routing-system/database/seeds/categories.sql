-- GENERATED from src/routing.py by complaint-routing-system/scripts/generate_seeds.py; do not edit by hand.
-- Regenerate when routing.py changes. Target tables are created by database/migrations/ (roadmap step 2).

INSERT INTO categories (name) VALUES
  ('Building Maintenance'),
  ('Graffiti & Vandalism'),
  ('Noise & Disturbance'),
  ('Parking & Vehicles'),
  ('Parks & Grounds'),
  ('Public Health & Pests'),
  ('Road Infrastructure'),
  ('Street Lighting & Signals'),
  ('Waste & Sanitation'),
  ('Water & Sewer')
ON CONFLICT (name) DO NOTHING;
