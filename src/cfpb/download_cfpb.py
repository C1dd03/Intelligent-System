"""Fetch the archived CFPB complaint-narrative corpus.

SECONDARY DATASET -- used only to check that the same pipeline works on genuine
consumer-written prose. Never merged with NYC 311, never shares a vectorizer or
a model.

WHY AN ARCHIVED SNAPSHOT
------------------------
The CFPB **ceased publishing consumer complaint narratives on 14 August 2026**.
Previously published narratives were moved to the agency's FOIA Reading Room.

This was verified directly rather than assumed. Every live route now returns
the same 15 columns with no narrative field:

  * search API, six parameter combinations   -> five x HTTP 200 (15 fields, no
                                                narrative); one x HTTP 400 --
                                                the `field=complaint_what_happened`
                                                attempt, "not a valid choice"
  * search API `format=csv` export           -> 15 columns, no narrative
  * bulk export complaints.csv.zip (345 MB)  -> 15 columns, no narrative

See `reports/metrics/cfpb_access_probe.json` and the CFPB announcement:
https://www.consumerfinance.gov/about-us/newsroom/the-cfpb-to-cease-discretionary-publication-of-complaint-narratives-and-visualizations/

So this module uses a PRE-CESSATION ARCHIVED SNAPSHOT hosted on HuggingFace.
The underlying data is a United States federal government work in the public
domain. It is documented throughout as an archived snapshot, never as the
current contents of the live database.

Usage
-----
    python src/cfpb/download_cfpb.py
    python src/cfpb/download_cfpb.py --force
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import config  # noqa: E402

# Archived snapshot. Columns: text (consumer narrative), label (product slug),
# product_raw (official CFPB Product value).
HF_DATASET = "liri-uzh/cfpb-complaints-mini"
HF_PARQUET_API = "https://datasets-server.huggingface.co/parquet"

PROVENANCE = config.DATA_RAW / "cfpb_provenance.json"

TEXT_COLUMN = "text"
PRODUCT_COLUMN = "product_raw"
LABEL_COLUMN = "label"

CESSATION_DATE = "2026-08-14"


def parquet_urls() -> list[dict]:
    """Ask the HuggingFace datasets server where the parquet files live."""
    response = requests.get(HF_PARQUET_API, params={"dataset": HF_DATASET},
                            timeout=120)
    response.raise_for_status()

    files = response.json().get("parquet_files", [])
    if not files:
        raise RuntimeError(f"no parquet files listed for {HF_DATASET}")

    for entry in files:
        print(f"  {entry.get('split'):<6} "
              f"{entry.get('size', 0) / 1e6:>6.1f} MB  {entry.get('url')}")
    return files


def load_snapshot() -> pd.DataFrame:
    """Download every split and concatenate.

    The snapshot ships a train/test split, but this project applies its own
    split with its own fixed seed, so the two are merged and re-split later.
    That keeps the CFPB methodology identical to the primary track rather than
    inheriting someone else's partition.
    """
    print(f"Locating parquet files for {HF_DATASET} ...")
    files = parquet_urls()

    frames = []
    for entry in files:
        split = entry.get("split")
        print(f"\nReading split {split!r} ...")
        frame = pd.read_parquet(entry["url"])
        frame["source_split"] = split
        print(f"  {len(frame):,} rows, columns: {list(frame.columns)}")
        frames.append(frame)

    combined = pd.concat(frames, ignore_index=True)
    print(f"\nCombined: {len(combined):,} rows")
    return combined


def verify_narratives(frame: pd.DataFrame) -> None:
    """Gate: confirm this really is consumer prose, not picklist values.

    The whole point of the secondary corpus is free text. If what arrives is
    short controlled vocabulary, stop -- using it would defeat the purpose.
    """
    if TEXT_COLUMN not in frame.columns:
        raise RuntimeError(
            f"{TEXT_COLUMN!r} missing. Columns: {list(frame.columns)}"
        )

    text = frame[TEXT_COLUMN].dropna().astype(str)
    words = text.str.split().str.len()

    print("\nNarrative check:")
    print(f"  rows with text : {len(text):,}")
    print(f"  words per text : mean {words.mean():.0f}, "
          f"median {words.median():.0f}, min {words.min()}, max {words.max()}")

    # Picklist values run to a couple of words; real narratives run to dozens.
    if words.mean() < 20:
        raise RuntimeError(
            f"mean length {words.mean():.1f} words looks like picklist values, "
            f"not consumer narratives. STOP."
        )

    print(f"  sample: {' '.join(text.iloc[0].split())[:300]}...")
    print("  -> confirmed free-text consumer prose")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    config.ensure_directories()

    if config.CFPB_RAW_CSV.exists() and not args.force:
        existing = pd.read_csv(config.CFPB_RAW_CSV, low_memory=False)
        print(f"{config.CFPB_RAW_CSV} already exists ({len(existing):,} rows). "
              f"Use --force to rebuild.")
        return 0

    frame = load_snapshot()

    try:
        verify_narratives(frame)
    except RuntimeError as exc:
        print(f"\nGATE FAILED: {exc}", file=sys.stderr)
        return 2

    frame.to_csv(config.CFPB_RAW_CSV, index=False, encoding="utf-8")
    print(f"\nWrote {len(frame):,} rows -> {config.CFPB_RAW_CSV}")

    print("\nRows per product:")
    for product, n in frame[PRODUCT_COLUMN].value_counts().items():
        print(f"  {str(product)[:58]:<58} {n:>6,}")

    words = frame[TEXT_COLUMN].astype(str).str.split().str.len()
    PROVENANCE.write_text(json.dumps({
        "dataset_name": "CFPB Consumer Complaint Database (archived snapshot)",
        "original_source": "Consumer Financial Protection Bureau",
        "snapshot_host": f"HuggingFace: {HF_DATASET}",
        "retrieved_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "rows": int(len(frame)),
        "products": {str(k): int(v) for k, v in
                     frame[PRODUCT_COLUMN].value_counts().items()},
        "text_column": TEXT_COLUMN,
        "mean_narrative_words": float(round(words.mean(), 1)),
        "median_narrative_words": float(words.median()),
        "IMPORTANT_provenance_note": (
            f"This is an ARCHIVED SNAPSHOT taken before {CESSATION_DATE}. The "
            f"CFPB ceased publishing consumer complaint narratives on "
            f"{CESSATION_DATE}; the live database no longer contains them, as "
            f"verified across the search API, its CSV export and the 345 MB "
            f"bulk export (all return 15 columns with no narrative field). "
            f"This snapshot does NOT represent the current contents of the "
            f"live CFPB database. Underlying data is a US federal government "
            f"work in the public domain."
        ),
        "role": (
            "SECONDARY validation corpus only. Financial-services domain with "
            "different labels from NYC 311. Never merged with the primary "
            "dataset; never shares a vectorizer or model."
        ),
    }, indent=2), encoding="utf-8")
    print(f"Wrote provenance -> {PROVENANCE}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
