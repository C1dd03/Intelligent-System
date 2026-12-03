# Demo data plan

Status: **not entered yet.**

Entering this plan writes permanent records to the `complaints` database. A
complaint and a decision cannot be deleted or edited later. Notes and reasons
contain no personal details.

The model column shows what the deployed model V2 returned for each text on
3 December 2026, through the ML service's `/predict`. That call scores the text
and stores nothing. The same text gets the same result. Places are public
streets and landmarks: search for them, or pin them on the map.

## Step 1: submit batch A, signed out (20 complaints)

| # | Complaint text | Place | Model: category, office, confidence | Planned decision |
|---|---|---|---|---|
| A1 | Big pothole in the right lane on Atlantic Ave just past the Nostrand Ave light. Two cars blew tires on it this week and when it rains it fills with water so you can't see it. | Atlantic Ave & Nostrand Ave, Brooklyn | Road Infrastructure, Public Works, 0.93 | `publicworks.admin` approves: Road Infrastructure |
| A2 | The street light on the corner of W 145th St and Amsterdam Ave has been out for about two weeks. The whole block is pitch dark at night and people are scared walking home from the train. | W 145th St & Amsterdam Ave, Manhattan | Street Lighting & Signals, Public Works, 0.99 | `publicworks.admin` approves: Street Lighting & Signals |
| A3 | Traffic signal at Queens Blvd and 63rd Dr is stuck flashing red in every direction since this morning and cars are not stopping properly. | Queens Blvd & 63rd Dr, Queens | Street Lighting & Signals, Public Works, 0.99 | leave pending |
| A4 | Garbage pickup skipped our building again on Tuesday. Bags are piling up on the sidewalk out front and rats are getting into them. | E 88th St & 1st Ave, Manhattan | Waste & Sanitation, Sanitation, 1.00 | `sanitation.admin` approves: Waste & Sanitation |
| A5 | Someone dumped an old mattress, a couch and a pile of construction debris on the sidewalk next to the vacant lot on Jamaica Ave. It has been there five days. | Jamaica Ave & 168th St, Queens | Waste & Sanitation, Sanitation, 0.99 | `sanitation.admin` approves: Waste & Sanitation |
| A6 | No water pressure in our whole building since last night, the faucets barely drip. Neighbors on the block say the same thing. | Grand Concourse & E 167th St, Bronx | Water & Sewer, Water Services, 0.85 | leave pending |
| A7 | Water is gushing out of the street next to the fire hydrant on Bergen St, looks like a broken water main. The road is starting to flood. | Bergen St & 5th Ave, Brooklyn | Water & Sewer, Water Services, 1.00 | `water.admin` approves: Water & Sewer |
| A8 | Mosquitoes everywhere around the standing water in the empty lot, it has been stagnant for weeks. | Rockaway Blvd & 130th St, Queens | Water & Sewer, Water Services, 0.66 | `water.admin` **forwards** to Health & Safety Office, note "Standing water and mosquitoes: pest control, not a water service problem."; then `healthsafety.admin` approves: Public Health & Pests |
| A9 | The swings in the playground at the north end of the park are broken, one seat is hanging by a single chain and kids still try to use it. | Highbridge Park, Manhattan | Parks & Grounds, Parks & Recreation, 1.00 | `parks.admin` approves: Parks & Grounds |
| A10 | Kids keep setting off fireworks in the park after dark and the noise and smoke go on for hours. | Flushing Meadows Corona Park, Queens | Parks & Grounds, **Needs Manual Review**, 0.50 | `servicedesk.admin` **forwards** to Police Department (Non-Emergency), note "Fireworks noise at night."; then `police-nonemergency.admin` approves: Noise & Disturbance |
| A11 | Loud party music from the apartment upstairs every night until 3 or 4 am, it has gone on all week. We asked them nicely twice. | Ocean Ave & Cortelyou Rd, Brooklyn | Noise & Disturbance, Police (Non-Emergency), 1.00 | `police-nonemergency.admin` approves: Noise & Disturbance |
| A12 | The construction crew next door starts jackhammering at 6 am on Saturdays, way before the allowed hours. | W 50th St & 10th Ave, Manhattan | Noise & Disturbance, Police (Non-Emergency), 1.00 | leave pending |
| A13 | A car is parked across my driveway again and I can't get out to go to work. Same gray sedan as last week. | Hylan Blvd & Midland Ave, Staten Island | Parking & Vehicles, Traffic & Parking, 0.94 | `parking.admin` approves: Parking & Vehicles |
| A14 | There is a dead raccoon lying on the sidewalk near the bus stop and it smells. | Victory Blvd & Clove Rd, Staten Island | Road Infrastructure, Public Works, 0.88 | `publicworks.admin` **forwards** to Sanitation Department, note "Dead animal removal is handled by Sanitation."; then `sanitation.admin` approves: Waste & Sanitation |
| A15 | Graffiti sprayed all over the front wall and the side door of the public library branch, it showed up overnight. | Library branch, Fordham Rd, Bronx | Graffiti & Vandalism, Facilities Maintenance, 0.99 | `facilities.admin` approves: Graffiti & Vandalism |
| A16 | The heat has been off in our building since Friday, it is 55 degrees inside the apartment and the landlord is not answering. | Broadway & W 181st St, Manhattan | Building Maintenance, Facilities Maintenance, 1.00 | `facilities.admin` approves: Building Maintenance |
| A17 | Rats running in and out of the garbage area behind the restaurant on the corner every evening, and there are droppings by the bus stop. | Steinway St & 30th Ave, Queens | Public Health & Pests, Health & Safety, 0.99 | `healthsafety.admin` approves: Public Health & Pests |
| A18 | The road outside the school is covered in trash bags and food waste that spilled out of the bins, cars are driving right over it. | Linden Blvd & Pennsylvania Ave, Brooklyn | Waste & Sanitation, Sanitation, 0.91 | leave pending |
| A19 | testing testing does this thing even work lol | none | Building Maintenance, Facilities Maintenance, 0.92 | `facilities.admin` **rejects**, reason "Test message, not a complaint." |
| A20 | The ceiling in the hallway of the community center is leaking water onto the floor right by the stairs, someone is going to slip. | Community center, Kingsbridge Rd, Bronx | Building Maintenance, Facilities Maintenance, 0.99 | leave pending |

## Step 2: decide

Sign in as each office account and make the decisions in the last column. A
forwarded complaint appears in the receiving office's queue as "Forwarded
here". That office then approves it.

## Step 3: blind labelling

As `super.admin`: Admin → Datasets → sample 2. The sample is random among the
complaints that have a prediction, no decision and no assignment: the pending
batch A items, and any older undecided complaint. Each sampled complaint's
office opens it, chooses **Approve: choose the category yourself**, and saves
the label it would choose without the suggestion.

## Step 4: submit batch B, signed out, after step 3

These wait for the live demo (`DEMO_SCRIPT.md`). Submitting them after the
sample keeps them out of the blind draw. Do not decide them beforehand.

| # | Complaint text | Place | Model: category, office, confidence | During the demo |
|---|---|---|---|---|
| B1 | Someone keeps feeding pigeons in front of our building and there is bird mess everywhere on the steps and cars. | Kings Hwy & E 16th St, Brooklyn | Building Maintenance, **Needs Manual Review**, 0.53 | `servicedesk.admin` forwards to Health & Safety Office |
| B2 | hi this is a test of the new website please ignore | none | Public Health & Pests, **Needs Manual Review**, 0.40 | `servicedesk.admin` rejects |

The third live item, the Fordham Rd pothole, is typed live in demo step 2. The
model gives it Road Infrastructure, Public Works, 1.00.

## Result

The database ends with:

- about 22 new complaints;
- 15 decided before the demo: 11 approvals, 3 forwards each followed by the
  receiving office's approval, and 1 rejection;
- 2 blind labels;
- the rest pending.

History and the Dashboard then have content for every office.
