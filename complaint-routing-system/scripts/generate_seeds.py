"""Generate database/seeds/*.sql and routing.snapshot.json from the repository's src/routing.py.

The routing table in src/routing.py is the single source of truth for the 10
categories, the departments and the category -> department mapping. This
script re-derives the seed files (and a JSON snapshot the database tests
compare the seeded tables against) from it so the database cannot drift from
the ML repository without a visible diff. READ-ONLY on the ML side.

    python complaint-routing-system/scripts/generate_seeds.py           # write seeds + snapshot
    python complaint-routing-system/scripts/generate_seeds.py --check   # exit 1 if any output differs from routing.py
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
SYSTEM_ROOT = HERE.parents[1]
REPO_ROOT = HERE.parents[2]
sys.path.insert(0, str(REPO_ROOT / "src"))

import routing  # noqa: E402  (the existing, unchanged routing table)

SEEDS = SYSTEM_ROOT / "database" / "seeds"
HEADER = ("-- GENERATED from src/routing.py by complaint-routing-system/scripts/generate_seeds.py; do not edit by hand.\n"
          "-- Regenerate when routing.py changes. Target tables are created by database/migrations/ (roadmap step 2).\n\n")


def q(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def render() -> dict[str, str]:
    departments = sorted(set(routing.CATEGORY_TO_DEPARTMENT.values()) | {routing.FALLBACK_DEPARTMENT})
    snapshot = {
        "categories": list(routing.known_categories()),
        "departments": [
            {"name": d, "contact_email": routing.DEPARTMENT_CONTACTS.get(d, ""), "is_fallback": d == routing.FALLBACK_DEPARTMENT}
            for d in departments
        ],
        "routing": {c: routing.CATEGORY_TO_DEPARTMENT[c] for c in routing.known_categories()},
        "fallback_department": routing.FALLBACK_DEPARTMENT,
    }
    return {
        "departments.sql": HEADER + "INSERT INTO departments (name, contact_email, is_fallback) VALUES\n" + ",\n".join(
            f"  ({q(d)}, {q(routing.DEPARTMENT_CONTACTS.get(d, ''))}, {'TRUE' if d == routing.FALLBACK_DEPARTMENT else 'FALSE'})"
            for d in departments) + "\nON CONFLICT (name) DO NOTHING;\n",
        "categories.sql": HEADER + "INSERT INTO categories (name) VALUES\n" + ",\n".join(
            f"  ({q(c)})" for c in routing.known_categories()) + "\nON CONFLICT (name) DO NOTHING;\n",
        "routing.sql": HEADER + "-- One row per category: the department the ML repository's routing table assigns.\n"
        "INSERT INTO category_routing (category_name, department_name) VALUES\n" + ",\n".join(
            f"  ({q(c)}, {q(routing.CATEGORY_TO_DEPARTMENT[c])})" for c in routing.known_categories())
        + "\nON CONFLICT (category_name) DO UPDATE SET department_name = EXCLUDED.department_name;\n"
        f"-- Fallback for unknown / missing / low-confidence categories: {routing.FALLBACK_DEPARTMENT}\n",
        "routing.snapshot.json": json.dumps(snapshot, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the seed files match routing.py without writing")
    args = parser.parse_args()
    rendered = render()
    SEEDS.mkdir(parents=True, exist_ok=True)
    differences = []
    for name, text in rendered.items():
        path = SEEDS / name
        current = path.read_text(encoding="utf-8") if path.exists() else None
        if current != text:
            differences.append(name)
            if not args.check:
                path.write_text(text, encoding="utf-8", newline="\n")
    if args.check:
        print("seeds match src/routing.py" if not differences else f"seeds DIFFER from src/routing.py: {differences}")
        return 0 if not differences else 1
    print(f"seeds written to {SEEDS} ({len(routing.known_categories())} categories); changed: {differences or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
