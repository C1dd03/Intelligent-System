"""Write the cross-language duplicate-group fixture for the backend's TypeScript port.

    complaint-routing-system/ml/.venv/Scripts/python.exe complaint-routing-system/scripts/export_duplicate_fixture.py
    ... export_duplicate_fixture.py --check      # exit 1 if the committed file is stale

Runs the reference implementation, src/feedback/dataset.py (text_hash and
duplicate_groups, imported read-only), over a fixed list of normalised texts
and writes backend/test/fixtures/duplicate-groups.json. The backend unit test
requires src/datasets/duplicates.ts to produce exactly the same values.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
SYSTEM_ROOT = HERE.parents[1]
REPO_ROOT = HERE.parents[2]
TARGET = SYSTEM_ROOT / "backend" / "test" / "fixtures" / "duplicate-groups.json"

if str(REPO_ROOT / "src") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "src"))

# Normalised texts only ([a-z0-9] and single spaces), as src/preprocessing.py produces them.
TEXTS = [
    # the reference's own case (tests/test_feedback.py::test_near_duplicates_share_a_group)
    "garbage not collected bins waste",
    "garbage not collected bins waste today",
    "water leak pipe burst",
    "",
    # identical texts, including repeats far apart
    "loud music from the apartment upstairs every night",
    "loud music from the apartment upstairs every night",
    # chain: a~b (4/5 = 0.8) and b~c (5/6), but a and c alone are 4/6 = 0.67
    "rats seen near trash",
    "rats seen near trash bins",
    "rats seen near trash bins daily",
    # boundary pairs: exactly 0.80 joins (8/10), just below does not (15/19 = 0.789)
    "street light out on corner of main road",                                                   # 8 tokens
    "street light out on corner of main road tonight again",                                     # 10 tokens: 8/10
    "car parked in front of my driveway since early this morning blocking exit to garage",       # 15 tokens
    "car parked in front of my driveway since early this morning blocking exit to garage door every single day",  # 19: 15/19
    # single-token texts, one of them repeated
    "noise",
    "noise",
    "graffiti",
    "pothole",
    # 3/4 = 0.75 stays apart
    "tree branch fallen",
    "tree branch fallen down",
    # word order does not matter for a token set
    "heat not working in apartment",
    "apartment in working not heat",
    # varied complaints in the style of the corpus
    "there is a large pothole on the main road near the bus stop",
    "the street light on the corner of our block has been out for a week",
    "garbage has not been collected from our building for two weeks",
    "water is leaking from a burst pipe in the hallway of our apartment building",
    "a tree branch has fallen down and is blocking the sidewalk in the park",
    "rats were seen near the trash bins behind the restaurant",
    "loud music from the next building every night",
    "a car has been parked in front of the driveway for three days",
    "someone spray painted the wall of the store on our street",
    "asdfgh qwerty zxcvb",
    "no hot water in the building since monday",
    "illegal dumping of mattresses on the sidewalk",
    "traffic signal is not working at the intersection",
    "sewer backup in the basement smells terrible",
    "dog barking all night in the yard next door",
    "abandoned vehicle with no plates on our street",
    "broken sidewalk is a tripping hazard near the school",
    "elevator in our building has been broken for a month",
    "construction noise before seven in the morning",
    "dead animal on the road near the park entrance",
    "fire hydrant leaking water onto the street",
    "mold growing on the bathroom ceiling",
    "fireworks every night in the park",
    "overflowing litter basket on the corner",
    "street flooding after the rain storm",
    "homeless encampment blocking the subway entrance",
    "food truck selling without a permit",
    "there is a large pothole on the main road near the bus stop",
    "the street light on the corner of our block has been out for a week",
    "garbage not collected bins waste",
    "",
]


def render() -> str:
    from feedback import dataset, settings

    payload = {
        "source": "src/feedback/dataset.py (text_hash, duplicate_groups)",
        "jaccard": settings.NEAR_DUPLICATE_JACCARD,
        "texts": TEXTS,
        "text_hashes": [dataset.text_hash(t) for t in TEXTS],
        "groups": dataset.duplicate_groups(TEXTS),
    }
    return json.dumps(payload, indent=2, ensure_ascii=False) + "\n"


def main(argv: list[str]) -> int:
    rendered = render().encode("utf-8")
    if "--check" in argv:
        current = TARGET.read_bytes() if TARGET.exists() else b""
        if current != rendered:
            print(f"STALE   {TARGET.relative_to(SYSTEM_ROOT)} (re-run without --check)")
            return 1
        print(f"OK      {TARGET.relative_to(SYSTEM_ROOT)} matches the reference implementation ({len(TEXTS)} texts)")
        return 0
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_bytes(rendered)                      # bytes: LF line endings on every platform
    print(f"WROTE   {TARGET.relative_to(SYSTEM_ROOT)} ({len(TEXTS)} texts)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
