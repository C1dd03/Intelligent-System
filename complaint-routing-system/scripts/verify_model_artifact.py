"""Verify that the model artifact and metadata the services will load are the
audited ones. READ-ONLY. Exit code 0 when both hashes match ml/model/MODEL_MANIFEST.json.

    python complaint-routing-system/scripts/verify_model_artifact.py
    MODEL_PATH=... METADATA_PATH=... python complaint-routing-system/scripts/verify_model_artifact.py
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
SYSTEM_ROOT = HERE.parents[1]          # complaint-routing-system/
REPO_ROOT = HERE.parents[2]            # repository root
MANIFEST = SYSTEM_ROOT / "ml" / "model" / "MODEL_MANIFEST.json"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    checks = {
        "artifact": Path(os.environ.get("MODEL_PATH", REPO_ROOT / manifest["artifact"]["actual_path_from_repository_root"])),
        "metadata": Path(os.environ.get("METADATA_PATH", REPO_ROOT / manifest["metadata"]["actual_path_from_repository_root"])),
    }
    ok = True
    for name, path in checks.items():
        expected = manifest[name]["sha256"]
        if not path.exists():
            print(f"MISSING  {name}: {path}")
            ok = False
            continue
        actual = sha256(path)
        status = "OK      " if actual == expected else "MISMATCH"
        ok &= actual == expected
        print(f"{status} {name}: {path}\n         expected {expected}\n         actual   {actual}")
    print("model artifact verification:", "PASSED" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
