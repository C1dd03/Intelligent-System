"""Artifact verification: the service refuses to start on any model it was
not audited with (ADR 0001).

The manifest `ml/model/MODEL_MANIFEST.json` records the SHA-256 of the
deployed pipeline and of its metadata. Before the model is loaded, both files
are hashed and compared; a mismatch, a missing file or a missing manifest
raises ArtifactMismatchError and the application does not come up.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path


class ArtifactMismatchError(RuntimeError):
    """The model or metadata on disk is not the audited one."""


@dataclass(frozen=True)
class VerifiedArtifact:
    model_path: Path
    metadata_path: Path
    model_sha256: str
    metadata_sha256: str
    manifest_path: Path


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_manifest(manifest_path: Path) -> dict:
    if not manifest_path.exists():
        raise ArtifactMismatchError(f"model manifest not found: {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for section in ("artifact", "metadata"):
        if section not in manifest or "sha256" not in manifest[section]:
            raise ArtifactMismatchError(f"model manifest lacks '{section}.sha256': {manifest_path}")
    return manifest


def verify_artifact(model_path: Path, metadata_path: Path, manifest_path: Path) -> VerifiedArtifact:
    """Hash both files and compare with the manifest. Raises on any difference."""
    manifest = load_manifest(manifest_path)
    problems: list[str] = []
    hashes: dict[str, str] = {}
    for name, path in (("artifact", model_path), ("metadata", metadata_path)):
        if not path.exists():
            problems.append(f"{name} missing: {path}")
            continue
        actual = sha256_of(path)
        expected = manifest[name]["sha256"]
        hashes[name] = actual
        if actual != expected:
            problems.append(f"{name} hash mismatch for {path}: expected {expected}, got {actual}")
    if problems:
        raise ArtifactMismatchError(
            "refusing to start: the model files are not the audited ones (" + "; ".join(problems) + ")"
        )
    return VerifiedArtifact(
        model_path=model_path,
        metadata_path=metadata_path,
        model_sha256=hashes["artifact"],
        metadata_sha256=hashes["metadata"],
        manifest_path=manifest_path,
    )
