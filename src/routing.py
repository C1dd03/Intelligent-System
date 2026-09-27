"""Service-department routing.

This is the NON-machine-learning half of the system, and keeping it separate is
deliberate.

    complaint text --[ ML model ]--> category --[ this table ]--> department
                     learned                      configured

The ML model predicts a CATEGORY and nothing else. This module then maps that
category to a department with an ordinary configurable lookup. No text is
inspected here; no keyword ever influences a classification. A hard-coded rule
is acceptable at this stage precisely because the prediction has already been
made.

Why the model is not trained to predict the department directly
---------------------------------------------------------------
Several categories legitimately share one department (Road Infrastructure and
Street Lighting & Signals both go to Public Works). Training on the department
label would erase that distinction, making the system unable to report *what*
the problem is -- only who should handle it. It would also hard-wire one
organisation's structure into the model weights, so a re-organisation would
require retraining instead of a one-line edit here.

IMPORTANT -- provenance of these department names
--------------------------------------------------
These are PROJECT-DEFINED routing destinations chosen to illustrate a general
public-service department structure. They are NOT the organisational structure
of the City of New York, and this project has no access to the internal
organisation of the data source. The NYC `agency` field is used only offline,
in reporting, as a sanity check that the category groupings are coherent.

Two destinations are named after the responding agency that the public dataset
records for most of the category's requests (measured on the prepared data):

  Parks & Grounds     -> Parks & Recreation Department
                         (100% Department of Parks and Recreation)
  Noise & Disturbance -> Police Department (Non-Emergency)
                         (71% New York City Police Department; the rest is
                         Environmental Protection 14% and Economic
                         Development Corporation 14%)

That is dataset-supported evidence for the NAME only. The table remains a
project-defined configuration, not a statement of NYC's operational process.

Replace the values below with real department names to deploy.
"""

from __future__ import annotations

# --------------------------------------------------------------------------
# category -> service department
# --------------------------------------------------------------------------
CATEGORY_TO_DEPARTMENT: dict[str, str] = {
    "Road Infrastructure":       "Public Works Department",
    "Street Lighting & Signals": "Public Works Department",
    "Water & Sewer":             "Water Services Department",
    "Waste & Sanitation":        "Sanitation Department",
    "Parks & Grounds":           "Parks & Recreation Department",
    "Building Maintenance":      "Facilities Maintenance Department",
    "Public Health & Pests":     "Health & Safety Office",
    "Noise & Disturbance":       "Police Department (Non-Emergency)",
    "Parking & Vehicles":        "Traffic & Parking Management",
    "Graffiti & Vandalism":      "Facilities Maintenance Department",
}

# Used when the category is unknown, missing, or the model was not confident
# enough to commit. Routing to a human is the safe failure mode.
FALLBACK_DEPARTMENT = "Needs Manual Review"

# Optional per-department contact metadata, kept here so the routing
# configuration stays in one place.
DEPARTMENT_CONTACTS: dict[str, str] = {
    "Public Works Department":           "publicworks@example.org",
    "Water Services Department":         "water@example.org",
    "Sanitation Department":             "sanitation@example.org",
    "Parks & Recreation Department":     "parks@example.org",
    "Facilities Maintenance Department": "facilities@example.org",
    "Health & Safety Office":            "healthsafety@example.org",
    "Police Department (Non-Emergency)": "police-nonemergency@example.org",
    "Traffic & Parking Management":      "parking@example.org",
    FALLBACK_DEPARTMENT:                 "servicedesk@example.org",
}


def route(category: object) -> str:
    """Map a predicted category to a service department.

    Never raises. An unknown, empty or missing category routes to manual
    review rather than failing -- a routing system that crashes on unexpected
    input is worse than one that escalates to a human.
    """
    if category is None:
        return FALLBACK_DEPARTMENT

    key = str(category).strip()
    if not key:
        return FALLBACK_DEPARTMENT

    return CATEGORY_TO_DEPARTMENT.get(key, FALLBACK_DEPARTMENT)


def contact_for(department: str) -> str | None:
    """Contact address for a department, if one is configured."""
    return DEPARTMENT_CONTACTS.get(department)


def known_categories() -> tuple[str, ...]:
    return tuple(sorted(CATEGORY_TO_DEPARTMENT))


def known_departments() -> tuple[str, ...]:
    return tuple(sorted(set(CATEGORY_TO_DEPARTMENT.values())))


def validate_against(categories) -> dict[str, list[str]]:
    """Cross-check this table against the categories the model can emit.

    Returns any category the model knows but this table does not (those would
    silently fall back to manual review), and any table entry the model can
    never produce (dead configuration).
    """
    model_categories = set(map(str, categories))
    table_categories = set(CATEGORY_TO_DEPARTMENT)

    return {
        "missing_from_routing_table": sorted(model_categories - table_categories),
        "unreachable_table_entries": sorted(table_categories - model_categories),
    }
