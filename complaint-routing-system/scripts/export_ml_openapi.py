"""Export the ML service's OpenAPI document to contracts/openapi/ml-service.openapi.json.

    complaint-routing-system/ml/.venv/Scripts/python.exe complaint-routing-system/scripts/export_ml_openapi.py
    ... export_ml_openapi.py --check      # exit 1 if the committed file is stale

Builds the FastAPI app without starting it (no model is loaded), so it runs
anywhere the service's web dependencies are installed.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
SYSTEM_ROOT = HERE.parents[1]
REPO_ROOT = HERE.parents[2]
TARGET = SYSTEM_ROOT / "contracts" / "openapi" / "ml-service.openapi.json"

for path in (SYSTEM_ROOT, REPO_ROOT / "src"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))


def render() -> str:
    from ml.app.main import create_app

    document = create_app().openapi()
    return json.dumps(document, indent=2, sort_keys=True) + "\n"


def main(argv: list[str]) -> int:
    rendered = render()
    if "--check" in argv:
        current = TARGET.read_text(encoding="utf-8") if TARGET.exists() else ""
        if current != rendered:
            print(f"STALE   {TARGET.relative_to(SYSTEM_ROOT)} (re-run without --check)")
            return 1
        print(f"OK      {TARGET.relative_to(SYSTEM_ROOT)} matches the application")
        return 0
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(rendered, encoding="utf-8")
    print(f"WROTE   {TARGET.relative_to(SYSTEM_ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
