"""Group raw NYC 311 `complaint_type` values into routable service categories.

This module defines the TARGET LABEL for the classifier. It is a data-design
artifact, not part of the model: the ML never sees it as input.

Why group at all
----------------
The raw dataset has roughly 450 complaint types. Most are far too rare to
train on, several are near-duplicates of each other (`Dirty Condition` vs
`Dirty Conditions`), and many are too fine-grained to correspond to a distinct
service department. Grouping produces categories that are:

  * well populated
  * meaningful and mutually distinguishable
  * plausibly mappable to one service department

IMPORTANT -- this is NOT keyword-based classification. This table maps a
STRUCTURED CATEGORICAL FIELD supplied by the source data to a coarser label,
offline, while building the training set. At prediction time the model sees
only free text and has no access to this table.
"""

from __future__ import annotations

# --------------------------------------------------------------------------
# complaint_type -> service category
#
# Keys are matched case-insensitively after whitespace trimming, because the
# source data is inconsistent (`HEAT/HOT WATER` beside `Street Condition`).
# --------------------------------------------------------------------------
COMPLAINT_TYPE_TO_CATEGORY: dict[str, str] = {
    # -- Road Infrastructure -------------------------------------------------
    "Street Condition": "Road Infrastructure",
    "Sidewalk Condition": "Road Infrastructure",
    "Curb Condition": "Road Infrastructure",
    "Snow or Ice": "Road Infrastructure",
    "Obstruction": "Road Infrastructure",
    "Traffic": "Road Infrastructure",
    "Highway Condition": "Road Infrastructure",
    "Bridge Condition": "Road Infrastructure",
    # Sidewalk damage caused by tree roots. Genuinely spans Parks and Roads;
    # filed here because the reported defect and the repair are to the
    # sidewalk. See EXPERIMENT_CONFIG.md.
    "Root/Sewer/Sidewalk Condition": "Road Infrastructure",

    # -- Street Lighting & Signals -------------------------------------------
    "Street Light Condition": "Street Lighting & Signals",
    "Traffic Signal Condition": "Street Lighting & Signals",
    "Street Sign - Damaged": "Street Lighting & Signals",
    "Street Sign - Missing": "Street Lighting & Signals",
    "Street Sign - Dangling": "Street Lighting & Signals",
    "Broken Parking Meter": "Street Lighting & Signals",
    "Broken Muni Meter": "Street Lighting & Signals",

    # -- Water & Sewer -------------------------------------------------------
    "Water System": "Water & Sewer",
    "Sewer": "Water & Sewer",
    "Water Conservation": "Water & Sewer",
    "Water Quality": "Water & Sewer",
    "Hydrant": "Water & Sewer",

    # -- Waste & Sanitation --------------------------------------------------
    "Missed Collection": "Waste & Sanitation",
    "Missed Collection (All Materials)": "Waste & Sanitation",
    "Dirty Condition": "Waste & Sanitation",
    "Dirty Conditions": "Waste & Sanitation",
    "Sanitation Condition": "Waste & Sanitation",
    "Illegal Dumping": "Waste & Sanitation",
    "Residential Disposal Complaint": "Waste & Sanitation",
    "Commercial Disposal Complaint": "Waste & Sanitation",
    "Request Large Bulky Item Collection": "Waste & Sanitation",
    "Electronics Waste Appointment": "Waste & Sanitation",
    "Street Sweeping Complaint": "Waste & Sanitation",
    "Recycling Enforcement": "Waste & Sanitation",
    "Litter Basket Request": "Waste & Sanitation",
    "Litter Basket / Request": "Waste & Sanitation",

    # -- Parks & Grounds -----------------------------------------------------
    "Damaged Tree": "Parks & Grounds",
    "Overgrown Tree/Branches": "Parks & Grounds",
    "Dead/Dying Tree": "Parks & Grounds",
    "New Tree Request": "Parks & Grounds",
    "Illegal Tree Damage": "Parks & Grounds",
    "Violation of Park Rules": "Parks & Grounds",
    "Animal in a Park": "Parks & Grounds",
    "Maintenance or Facility": "Parks & Grounds",

    # -- Building Maintenance ------------------------------------------------
    "HEAT/HOT WATER": "Building Maintenance",
    "PLUMBING": "Building Maintenance",
    "PAINT/PLASTER": "Building Maintenance",
    "DOOR/WINDOW": "Building Maintenance",
    "FLOORING/STAIRS": "Building Maintenance",
    "ELECTRIC": "Building Maintenance",
    "APPLIANCE": "Building Maintenance",
    "GENERAL": "Building Maintenance",
    "Elevator": "Building Maintenance",
    "General Construction/Plumbing": "Building Maintenance",
    "Building/Use": "Building Maintenance",
    "SAFETY": "Building Maintenance",
    "OUTSIDE BUILDING": "Building Maintenance",
    "Plumbing": "Building Maintenance",
    # In-apartment leaks reported to Housing Preservation & Development, not
    # water-main faults reported to Environmental Protection. Distinct from
    # "Water System" above. See EXPERIMENT_CONFIG.md.
    "WATER LEAK": "Building Maintenance",

    # -- Public Health & Pests -----------------------------------------------
    "Rodent": "Public Health & Pests",
    "UNSANITARY CONDITION": "Public Health & Pests",
    "Dead Animal": "Public Health & Pests",
    "Dead/Dying Animal": "Public Health & Pests",
    "Air Quality": "Public Health & Pests",
    "Indoor Air Quality": "Public Health & Pests",
    "Food Establishment": "Public Health & Pests",
    "Food Poisoning": "Public Health & Pests",
    "Lead": "Public Health & Pests",
    "Mold": "Public Health & Pests",
    "Standing Water": "Public Health & Pests",
    "Unsanitary Animal Pvt Property": "Public Health & Pests",

    # -- Noise & Disturbance -------------------------------------------------
    "Noise": "Noise & Disturbance",
    "Noise - Residential": "Noise & Disturbance",
    "Noise - Street/Sidewalk": "Noise & Disturbance",
    "Noise - Commercial": "Noise & Disturbance",
    "Noise - Vehicle": "Noise & Disturbance",
    "Noise - Helicopter": "Noise & Disturbance",
    "Noise - Park": "Noise & Disturbance",
    "Noise - House of Worship": "Noise & Disturbance",
    "Collection Truck Noise": "Noise & Disturbance",

    # -- Parking & Vehicles --------------------------------------------------
    "Illegal Parking": "Parking & Vehicles",
    "Blocked Driveway": "Parking & Vehicles",
    "Abandoned Vehicle": "Parking & Vehicles",
    "Derelict Vehicles": "Parking & Vehicles",
    "Derelict Vehicle": "Parking & Vehicles",
    "For Hire Vehicle Complaint": "Parking & Vehicles",
    "Taxi Complaint": "Parking & Vehicles",
    "Vehicle Enforcement": "Parking & Vehicles",

    # -- Graffiti & Vandalism ------------------------------------------------
    "Graffiti": "Graffiti & Vandalism",
    "Vandalism": "Graffiti & Vandalism",
}


# --------------------------------------------------------------------------
# Complaint types deliberately EXCLUDED, with the reason.
#
# The brief requires that removals be documented rather than silent. These are
# law-enforcement, social-services or consumer-protection matters. They are
# real 311 requests, but they do not route to a facilities service department,
# which is what this system models.
# --------------------------------------------------------------------------
EXCLUDED_COMPLAINT_TYPES: dict[str, str] = {
    "Homeless Person Assistance": "social services, not a facilities request",
    "Encampment": "social services; descriptor is almost always 'N/A'",
    "Panhandling": "law enforcement; descriptor is almost always 'N/A'",
    "Drug Activity": "law enforcement, not a facilities request",
    "Non-Emergency Police Matter": "law enforcement catch-all; not routable",
    "Consumer Complaint": "consumer protection, unrelated to facilities",
    "NonCompliance with Phased Reopening": "time-limited COVID-era enforcement",
    "Real Time Enforcement": "internal enforcement workflow, not a complaint",
    "Vendor Enforcement": "licensing enforcement, not a facilities request",
    "Outdoor Dining": "licensing enforcement, not a facilities request",
    "Lost Property": "TLC property recovery, not a service request",
    "Illegal Fireworks": "law enforcement; descriptor is almost always 'N/A'",
    "Animal-Abuse": "animal welfare enforcement, not a facilities request",
    "Investigations and Discipline (IAD)": "internal affairs, not a complaint",
    "Special Projects Inspection Team (SPIT)": "internal workflow",
}


# Lower-cased lookup built once, so matching tolerates the casing
# inconsistencies present in the source data.
_NORMALISED_MAP = {k.strip().lower(): v for k, v in COMPLAINT_TYPE_TO_CATEGORY.items()}
_NORMALISED_EXCLUDED = {k.strip().lower() for k in EXCLUDED_COMPLAINT_TYPES}

CATEGORIES: tuple[str, ...] = tuple(sorted(set(COMPLAINT_TYPE_TO_CATEGORY.values())))


def map_complaint_type(complaint_type: object) -> str | None:
    """Return the service category for a raw complaint type, or None.

    None means "drop this row" -- either the type is explicitly excluded or it
    is not in the mapping at all. Unmapped types are reported by
    `data_preparation.py` so nothing disappears silently.
    """
    if complaint_type is None:
        return None

    key = str(complaint_type).strip().lower()
    if not key or key in _NORMALISED_EXCLUDED:
        return None

    return _NORMALISED_MAP.get(key)


def is_excluded(complaint_type: object) -> bool:
    """True if this type was excluded on purpose (as opposed to unseen)."""
    if complaint_type is None:
        return False
    return str(complaint_type).strip().lower() in _NORMALISED_EXCLUDED
