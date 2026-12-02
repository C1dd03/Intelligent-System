"""Resident vocabulary for training-time augmentation (candidates V2 and V3).

KNOWLEDGE ADDED BY HAND. Every term below was written by hand by an AI
assistant (Claude) on 2 December 2026, in the session that built the Phase 2
candidate models. Nothing here was learned from data. It is a list of everyday
words and two-word phrases a resident might type for each NYC 311 complaint
type, and it is reported as hand-added knowledge wherever a model trained with
it is described (approved decision U8).

Scope: public NYC 311 service-request complaint types. NOT university data.

How it is used
--------------
candidate_model.augment() appends 2-4 of a row's complaint-type terms to about
30% of the training rows of each distinct complaint_text, at training time only.
It is never applied to test data, to the benchmark, or at prediction time, and
the saved pipelines contain no reference to this module.

Sources
-------
* The complaint type's descriptor values in data/processed/nyc311_clean.csv
  (what the type covers).
* The development half of benchmark v1 (data/benchmark/v1/benchmark_dev.csv)
  and the Phase 1B errors of the deployed model on it
  (reports/metrics/benchmark_v1_current__dev__items.csv). INFORMED_BY lists, per
  complaint type, the development ids whose wording or error informed its terms.
* Never the sealed half: benchmark_sealed.csv and benchmark_draft.csv were not
  opened by the session that wrote this file.

Rules (checked by check() and tests/test_candidate_model.py)
--------------------------------------------------------------
* every key is a complaint type in category_mapping.COMPLAINT_TYPE_TO_CATEGORY;
* 3-12 terms per type, each lowercase letters and single spaces, one or two
  words, no repeats within a type;
* no category names: no term is or contains one of the 10 category names
  (compared lowercase, with "&" read as a space or as "and"), and, to stay
  clearly away from label text, no term uses the label-only words in LABEL_WORDS.
  Everyday words that also occur inside a category name ("street", "water",
  "park", "road") are allowed, as they are in the training text itself.
"""

from __future__ import annotations

import re

import category_mapping

# Words that occur in category names but are labels rather than words a
# resident uses to describe a problem.
LABEL_WORDS = ("maintenance", "infrastructure", "disturbance", "sanitation", "vandalism")

TERMS: dict[str, tuple[str, ...]] = {
    # -- Road Infrastructure -----------------------------------------------
    "Street Condition": (
        "sinkhole", "crater", "bumpy", "asphalt", "badly patched", "steel plate",
        "road plate", "flat tire", "repaving", "deep hole"),
    "Sidewalk Condition": (
        "cracked pavement", "uneven slabs", "tripped", "trip hazard", "raised slab",
        "crumbling concrete", "caved", "broken curb"),
    "Snow or Ice": (
        "shoveled", "unshoveled", "icy", "slippery", "plows", "snowplow", "slush",
        "salted", "black ice"),
    "Obstruction": (
        "clutter", "boxes", "racks", "barely room", "cones", "construction cones",
        "overgrown bushes", "blocking walkway"),
    "Traffic": (
        "speeding", "speeders", "racing", "street racing", "burnouts", "gridlock",
        "truck traffic", "cutting through"),
    "Root/Sewer/Sidewalk Condition": (
        "tree roots", "roots lifted", "lifted sidewalk", "pushed up",
        "uneven sidewalk", "cracked concrete", "free repair"),

    # -- Street Lighting & Signals -------------------------------------------
    "Street Light Condition": (
        "lamp post", "lamppost", "streetlight", "street lamp", "pitch black",
        "completely dark", "flickering", "light pole", "stays on", "bulb out"),
    "Traffic Signal Condition": (
        "traffic light", "walk signal", "stuck red", "red light", "crosswalk button",
        "signal timing", "green light", "dark intersection", "pedestrian button",
        "signal box"),

    # -- Water & Sewer -------------------------------------------------------
    "Sewer": (
        "storm drain", "clogged drain", "sewage backup", "backed up", "manhole",
        "manhole cover", "flooded street", "sewage smell", "puddles", "overflowing"),
    "Water System": (
        "water main", "main break", "brown water", "low pressure", "hydrant open",
        "gushing", "rusty tap", "discolored", "bubbling", "water shutoff"),

    # -- Waste & Sanitation --------------------------------------------------
    "Missed Collection": (
        "garbage pickup", "pickup day", "garbage truck", "skipped pickup",
        "missed pickup", "recycling pickup", "trash day", "bins full", "picked up"),
    "Dirty Condition": (
        "litter", "littered", "filthy", "dog poop", "dog mess", "wrappers", "bottles",
        "never swept", "garbage everywhere", "dirty lot"),
    "Illegal Dumping": (
        "dumped", "dumped furniture", "dumped trash", "old couch", "mattress", "junk",
        "debris pile", "dumping ground", "left furniture"),
    "Residential Disposal Complaint": (
        "garbage bags", "loose bags", "ripped bags", "too early", "trash cans", "lids",
        "food scraps", "unsorted", "neighbor garbage", "garbage cans"),

    # -- Parks & Grounds -----------------------------------------------------
    "Damaged Tree": (
        "fallen branch", "limb", "broken branch", "split trunk", "tree fell",
        "uprooted", "leaning tree", "storm damage", "cracked branch", "huge limb"),
    "Overgrown Tree/Branches": (
        "overgrown", "needs trimming", "trim", "pruning", "low branches",
        "branches scraping", "tangled wires", "touching wires", "blocking window"),
    "Dead/Dying Tree": (
        "dead tree", "dying", "leafless", "bare branches", "bark peeling",
        "rotting trunk", "dried out", "never bloomed"),
    "Maintenance or Facility": (
        "playground", "swings", "water fountain", "park bathroom", "sprinklers",
        "broken bench", "basketball court", "locked bathrooms", "park gate",
        "ball field"),

    # -- Building Maintenance ------------------------------------------------
    "HEAT/HOT WATER": (
        "radiator", "radiators", "boiler", "freezing apartment", "cold radiator",
        "cold shower", "heat off", "lukewarm", "landlord"),
    "PLUMBING": (
        "toilet", "toilet running", "clogged toilet", "clogged sink", "leaky faucet",
        "dripping faucet", "shower drain", "pipes"),
    "PAINT/PLASTER": (
        "peeling paint", "flaking paint", "plaster", "crumbling plaster",
        "cracked ceiling", "cracked wall", "repaint", "landlord"),
    "DOOR/WINDOW": (
        "broken lock", "door lock", "front door", "lobby door", "window stuck",
        "drafty window", "cracked window", "loose window"),
    "FLOORING/STAIRS": (
        "floorboards", "loose boards", "sagging floor", "soft floor", "broken step",
        "stairs", "loose tiles", "cracked tiles"),
    "ELECTRIC": (
        "outlets", "dead outlet", "sparking outlet", "exposed wires",
        "breaker tripping", "fuse box", "apartment power"),
    "APPLIANCE": (
        "fridge", "stove", "oven", "burners", "freezer", "dishwasher", "landlord"),
    "GENERAL": (
        "intercom", "buzzer", "doorbell", "cabinet doors", "gas shutoff",
        "superintendent", "super", "landlord"),
    "Elevator": (
        "broken elevator", "stuck elevator", "elevator outage", "lift broken",
        "elevator repair"),
    "General Construction/Plumbing": (
        "scaffolding", "unpermitted", "permit posted", "illegal construction",
        "falling bricks", "extra floor", "stop work", "contractor"),
    "Building/Use": (
        "illegal apartments", "illegal units", "chopped up", "basement apartment",
        "rented rooms", "rooming house", "overcrowded", "illegal sublet"),
    "SAFETY": (
        "smoke alarm", "smoke detector", "carbon monoxide", "detector beeping",
        "window guards", "fire escape", "missing detector"),
    "WATER LEAK": (
        "ceiling leak", "leaking ceiling", "dripping", "drips", "water stain",
        "wet ceiling", "damp wall", "bucket"),

    # -- Public Health & Pests -----------------------------------------------
    "Rodent": (
        "rats", "mice", "rat holes", "burrows", "droppings", "rats running",
        "infestation"),
    "UNSANITARY CONDITION": (
        "cockroaches", "roaches", "bedbugs", "black mold", "moldy", "exterminator",
        "infested", "landlord", "mildew"),
    "Dead Animal": (
        "carcass", "roadkill", "dead raccoon", "dead cat", "dead bird",
        "dead squirrel", "dead deer", "dead pigeon", "rotting smell"),
    "Air Quality": (
        "fumes", "exhaust", "diesel fumes", "idling buses", "black smoke", "chimney",
        "burning smell", "smoky"),
    "Indoor Air Quality": (
        "chemical smell", "paint fumes", "fumes inside", "stuffy", "musty",
        "strong odor", "gas smell"),
    "Food Establishment": (
        "food poisoning", "got sick", "gloves", "spoiled", "dirty kitchen",
        "undercooked", "expired food", "handwashing"),
    "Lead": (
        "lead paint", "lead pipes", "test kit", "testing kit", "chipping paint",
        "paint dust", "test water"),

    # -- Noise & Disturbance -------------------------------------------------
    "Noise": (
        "jackhammering", "drilling", "early construction", "loud construction",
        "barking", "barks", "car alarm", "alarm blaring", "humming"),
    "Noise - Commercial": (
        "bass", "thumping", "nightclub", "lounge", "bar music", "blasting music",
        "loud bar", "dj"),
    "Noise - Helicopter": (
        "helicopters", "chopper", "choppers", "low flying", "rotors",
        "windows rattle"),
    "Noise - Park": (
        "speakers", "boombox", "park party", "drumming", "music night", "after dusk",
        "playground music"),
    "Noise - Residential": (
        "upstairs neighbors", "stomping", "loud neighbors", "neighbors partying",
        "footsteps", "dragging furniture", "yelling apartment", "loud tv"),
    "Noise - Street/Sidewalk": (
        "yelling", "shouting", "screaming", "crowd", "street party", "loud crowd",
        "hanging outside", "speaker sidewalk"),
    "Noise - Vehicle": (
        "honking", "horns", "car horns", "car stereo", "revving", "loud motorcycles",
        "loud exhaust", "music car"),

    # -- Parking & Vehicles --------------------------------------------------
    "Illegal Parking": (
        "parked illegally", "double parking", "tow", "towed", "parked crosswalk",
        "parking sign", "overnight parking"),
    "Blocked Driveway": (
        "driveway", "blocking driveway", "blocked in", "boxed in", "car blocking",
        "truck blocking", "van blocking"),
    "Abandoned Vehicle": (
        "abandoned car", "abandoned van", "flat tires", "same spot",
        "parking tickets", "unmoved", "covered leaves"),
    "Derelict Vehicles": (
        "stripped car", "burned car", "burned out", "junk car", "wrecked car",
        "plates missing", "cinder blocks", "rusted"),
    "For Hire Vehicle Complaint": (
        "cab", "cab driver", "taxi", "taxi driver", "rideshare", "overcharged",
        "reckless driver", "rude driver", "fare"),

    # -- Graffiti & Vandalism ------------------------------------------------
    "Graffiti": (
        "tagged", "tagging", "tags", "spray paint", "sprayed", "scrawled", "scratched",
        "etched", "markers", "defaced"),
}

# Development-half ids (benchmark v1) whose wording or Phase 1B error informed
# each type's terms. A type with no development item was written from its
# descriptors alone.
INFORMED_BY: dict[str, tuple[str, ...]] = {
    "Street Condition": ("NLB1-115", "NLB1-176", "NLB1-212"),
    "Sidewalk Condition": ("NLB1-232",),
    "Snow or Ice": ("NLB1-156", "NLB1-221", "NLB1-279"),
    "Obstruction": ("NLB1-257", "NLB1-310", "NLB1-317"),
    "Traffic": ("NLB1-195", "NLB1-226"),
    "Root/Sewer/Sidewalk Condition": ("NLB1-131", "NLB1-149", "NLB1-296"),
    "Street Light Condition": ("NLB1-043", "NLB1-059", "NLB1-179", "NLB1-230", "NLB1-277",
                               "NLB1-303", "NLB1-313"),
    "Traffic Signal Condition": ("NLB1-005", "NLB1-068", "NLB1-070", "NLB1-154", "NLB1-163",
                                 "NLB1-168", "NLB1-227"),
    "Sewer": ("NLB1-100", "NLB1-134", "NLB1-207", "NLB1-247", "NLB1-263", "NLB1-271",
              "NLB1-294", "NLB1-307", "NLB1-320"),
    "Water System": ("NLB1-127", "NLB1-184", "NLB1-191", "NLB1-215", "NLB1-243", "NLB1-265"),
    "Missed Collection": ("NLB1-075", "NLB1-164"),
    "Dirty Condition": ("NLB1-045", "NLB1-090", "NLB1-161"),
    "Illegal Dumping": ("NLB1-011", "NLB1-017", "NLB1-130", "NLB1-196", "NLB1-201", "NLB1-309"),
    "Residential Disposal Complaint": ("NLB1-027", "NLB1-122", "NLB1-204", "NLB1-258"),
    "Damaged Tree": ("NLB1-003", "NLB1-057", "NLB1-158", "NLB1-234", "NLB1-238"),
    "Overgrown Tree/Branches": ("NLB1-016", "NLB1-236", "NLB1-304"),
    "Dead/Dying Tree": ("NLB1-128", "NLB1-165", "NLB1-219"),
    "Maintenance or Facility": ("NLB1-046", "NLB1-047", "NLB1-177", "NLB1-292"),
    "HEAT/HOT WATER": ("NLB1-169",),
    "PLUMBING": ("NLB1-172", "NLB1-253"),
    "PAINT/PLASTER": ("NLB1-166", "NLB1-188"),
    "DOOR/WINDOW": ("NLB1-121",),
    "FLOORING/STAIRS": ("NLB1-133",),
    "ELECTRIC": ("NLB1-049",),
    "APPLIANCE": ("NLB1-222",),
    "GENERAL": ("NLB1-253",),
    "Elevator": ("NLB1-135",),
    "General Construction/Plumbing": ("NLB1-077", "NLB1-213"),
    "Building/Use": ("NLB1-092", "NLB1-185"),
    "SAFETY": (),
    "WATER LEAK": ("NLB1-076",),
    "Rodent": ("NLB1-157",),
    "UNSANITARY CONDITION": ("NLB1-145", "NLB1-272"),
    "Dead Animal": ("NLB1-002", "NLB1-244", "NLB1-305"),
    "Air Quality": ("NLB1-063", "NLB1-239", "NLB1-291"),
    "Indoor Air Quality": ("NLB1-254",),
    "Food Establishment": ("NLB1-250", "NLB1-260", "NLB1-293"),
    "Lead": ("NLB1-096", "NLB1-159"),
    "Noise": ("NLB1-013", "NLB1-289"),
    "Noise - Commercial": ("NLB1-028", "NLB1-209"),
    "Noise - Helicopter": ("NLB1-094", "NLB1-148"),
    "Noise - Park": ("NLB1-061",),
    "Noise - Residential": ("NLB1-103", "NLB1-314"),
    "Noise - Street/Sidewalk": ("NLB1-029", "NLB1-074", "NLB1-141", "NLB1-285"),
    "Noise - Vehicle": ("NLB1-093", "NLB1-287"),
    "Illegal Parking": ("NLB1-060", "NLB1-107", "NLB1-132", "NLB1-245"),
    "Blocked Driveway": ("NLB1-041", "NLB1-160"),
    "Abandoned Vehicle": ("NLB1-139", "NLB1-193", "NLB1-249", "NLB1-284"),
    "Derelict Vehicles": ("NLB1-065", "NLB1-097"),
    "For Hire Vehicle Complaint": ("NLB1-008", "NLB1-308", "NLB1-312"),
    "Graffiti": ("NLB1-007", "NLB1-026", "NLB1-037", "NLB1-062", "NLB1-072", "NLB1-078",
                 "NLB1-079", "NLB1-089", "NLB1-117", "NLB1-123", "NLB1-136", "NLB1-173",
                 "NLB1-198", "NLB1-208", "NLB1-266"),
}

MIN_TERMS, MAX_TERMS = 3, 12
_TERM = re.compile(r"[a-z]+( [a-z]+)?")


def category_name_forms() -> set[str]:
    """Each category name, lowercase, with "&" read as a space and as "and"."""
    forms = set()
    for name in category_mapping.CATEGORIES:
        low = name.lower()
        forms.add(re.sub(r"\s+", " ", low.replace("&", " ")).strip())
        forms.add(re.sub(r"\s+", " ", low.replace("&", "and")).strip())
        forms.add(low)
    return forms


def informed_ids() -> list[str]:
    """Every development id that informed the vocabulary, sorted."""
    return sorted({i for ids in INFORMED_BY.values() for i in ids})


def check(terms: dict[str, tuple[str, ...]] = TERMS) -> list[str]:
    """Every rule violation in a vocabulary; an empty list means it is valid."""
    problems = []
    known = set(category_mapping.COMPLAINT_TYPE_TO_CATEGORY)
    names = category_name_forms()
    for complaint_type, values in terms.items():
        if complaint_type not in known:
            problems.append(f"{complaint_type!r}: not a known complaint type")
        if not MIN_TERMS <= len(values) <= MAX_TERMS:
            problems.append(f"{complaint_type!r}: {len(values)} terms, needs {MIN_TERMS}-{MAX_TERMS}")
        if len(set(values)) != len(values):
            problems.append(f"{complaint_type!r}: a term appears twice")
        for term in values:
            if not _TERM.fullmatch(term):
                problems.append(f"{complaint_type!r}: {term!r} is not one or two lowercase words")
            if any(name in term for name in names):
                problems.append(f"{complaint_type!r}: {term!r} contains a category name")
            if set(term.split()) & set(LABEL_WORDS):
                problems.append(f"{complaint_type!r}: {term!r} uses a label word")
    return problems
