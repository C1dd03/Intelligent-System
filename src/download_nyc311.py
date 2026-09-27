"""Download a manageable, per-class-capped subset of NYC 311 Service Requests.

PRIMARY DATASET. Public municipal service-request data from NYC Open Data
(dataset erm2-nwe9). This is NOT university data and NOT confidential
institutional complaint data.

Strategy
--------
The 2020-present slice holds roughly 22.5 million rows and is dominated by a
handful of complaint types (Illegal Parking alone is ~2.9M). Downloading it
whole would be wasteful and would produce a hopelessly imbalanced dataset.

Instead:

1. Ask the API which complaint types are the highest-volume in the configured
   date window. The list is DISCOVERED, not hard-coded, so re-running this
   script reproduces the selection from the live data.
2. Pull at most NYC_ROWS_PER_TYPE rows for each of the top NYC_TOP_N_TYPES
   types -- ONE unordered request per type (no $order, no $offset). See
   fetch_rows_for_type for the measured reason paging is avoided.

Capping at query time is what keeps the class distribution workable.

Usage
-----
    python src/download_nyc311.py
    python src/download_nyc311.py --force      # re-download, ignore cache
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone

import pandas as pd
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

import config

# Per-complaint-type checkpoints. A long download over a flaky connection must
# not lose everything on the last request, so each type is cached as soon as it
# completes and a re-run resumes from there.
CACHE_DIR = config.DATA_RAW / "_cache"

_SESSION: requests.Session | None = None


def get_session() -> requests.Session:
    """One pooled, retrying session for the whole run.

    Connection reuse matters here beyond mere speed: a fresh connection per
    request means a fresh DNS lookup per request, and sustained lookups against
    the same host are what caused the earlier run to die with
    `getaddrinfo failed` partway through.
    """
    global _SESSION
    if _SESSION is not None:
        return _SESSION

    session = requests.Session()
    retry = Retry(
        total=6,
        connect=6,
        read=6,
        backoff_factor=2.0,          # 2s, 4s, 8s, 16s, 32s, 64s
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset(["GET"]),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry, pool_connections=4, pool_maxsize=4)
    session.mount("https://", adapter)
    session.headers.update({
        "Accept": "application/json",
        # Ask for a keep-alive connection explicitly.
        "Connection": "keep-alive",
    })

    _SESSION = session
    return session


def _get(params: dict, *, what: str) -> list[dict]:
    """GET the Socrata endpoint, returning decoded JSON rows.

    urllib3 handles transport-level retries; this loop adds an outer layer for
    DNS failures, which urllib3 does not retry, plus a longer cool-off.
    """
    session = get_session()
    last_error: Exception | None = None

    for attempt in range(1, config.NYC_MAX_RETRIES + 1):
        try:
            response = session.get(
                config.NYC_ENDPOINT,
                params=params,
                timeout=config.NYC_REQUEST_TIMEOUT,
            )
            response.raise_for_status()
            return response.json()
        except (requests.RequestException, json.JSONDecodeError) as exc:
            last_error = exc
            if attempt < config.NYC_MAX_RETRIES:
                backoff = 10 * attempt
                print(f"    {exc.__class__.__name__} for {what}; "
                      f"cooling off {backoff}s "
                      f"(attempt {attempt}/{config.NYC_MAX_RETRIES - 1})",
                      flush=True)
                time.sleep(backoff)
                # A DNS failure often means the pooled connection is poisoned;
                # drop the session so the next attempt starts clean.
                global _SESSION
                if _SESSION is not None:
                    _SESSION.close()
                    _SESSION = None
                session = get_session()

    raise RuntimeError(f"Failed to fetch {what} after "
                       f"{config.NYC_MAX_RETRIES} attempts: {last_error}")


def _cache_path(complaint_type: str):
    slug = re.sub(r"[^a-z0-9]+", "_", complaint_type.lower()).strip("_")
    return CACHE_DIR / f"{slug}.json"


def discover_top_complaint_types() -> pd.DataFrame:
    """Return the highest-volume complaint types in the configured window.

    Uses a server-side GROUP BY so we never download rows just to count them.
    """
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache = CACHE_DIR / "_complaint_type_counts.json"

    if cache.exists():
        rows = json.loads(cache.read_text(encoding="utf-8"))
        print(f"Using cached complaint-type counts ({len(rows)} types)")
        frame = pd.DataFrame(rows)
        frame["cnt"] = frame["cnt"].astype(int)
        return frame

    print(f"Discovering top {config.NYC_TOP_N_TYPES} complaint types "
          f"since {config.NYC_DATE_MIN[:10]} ...", flush=True)

    rows = _get(
        {
            "$select": "complaint_type,count(*) AS cnt",
            "$where": f"created_date >= '{config.NYC_DATE_MIN}'",
            "$group": "complaint_type",
            "$order": "cnt DESC",
            "$limit": config.NYC_TOP_N_TYPES,
        },
        what="complaint-type counts",
    )
    cache.write_text(json.dumps(rows), encoding="utf-8")

    frame = pd.DataFrame(rows)
    frame["cnt"] = frame["cnt"].astype(int)
    total = frame["cnt"].sum()
    print(f"  {len(frame)} types covering {total:,} service requests "
          f"in the window")
    return frame


def fetch_rows_for_type(complaint_type: str, limit: int) -> list[dict]:
    """Fetch up to `limit` rows for one complaint type in a single request.

    Why one request with no $order
    ------------------------------
    Sorting is catastrophically expensive on this dataset. Measured against
    `Illegal Parking` (1,530,887 rows in the window, per the cached type
    counts), one page of 2,000:

        $order=unique_key   timed out (>120s)
        $order=:id          96.1s
        no $order            1.4s

    Socrata has to sort the entire matching set before it can apply an offset.
    So offset paging with a sort is unusable here, and offset paging *without*
    a sort is unsafe -- rows can repeat or be skipped between pages.

    The fix is to avoid paging altogether: Socrata serves up to 50,000 rows in
    one request, and the per-type cap is far below that. One request per type,
    no sort, no offset.

    SAMPLING CAVEAT: without $order this takes the rows in whatever order the
    API returns them, which is a convenience sample, not a uniform random
    sample of the type. It is recorded in EXPERIMENT_CONFIG.md section 2
    rather than presented as random sampling.
    """
    if limit > config.NYC_MAX_SINGLE_REQUEST:
        raise ValueError(
            f"limit {limit} exceeds the single-request maximum "
            f"{config.NYC_MAX_SINGLE_REQUEST}"
        )

    escaped = complaint_type.replace("'", "''")

    return _get(
        {
            "$select": ",".join(config.NYC_COLUMNS),
            "$where": (
                f"created_date >= '{config.NYC_DATE_MIN}' "
                f"AND complaint_type = '{escaped}'"
            ),
            "$limit": limit,
        },
        what=f"rows for {complaint_type!r}",
    )


def download() -> pd.DataFrame:
    types = discover_top_complaint_types()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    all_rows: list[dict] = []
    print(f"\nDownloading up to {config.NYC_ROWS_PER_TYPE:,} rows per type ...")
    print(f"(checkpointing to {CACHE_DIR}; re-run to resume)\n", flush=True)

    for position, row in enumerate(types.itertuples(index=False), start=1):
        available = int(row.cnt)
        target = min(config.NYC_ROWS_PER_TYPE, available)
        cache = _cache_path(row.complaint_type)

        if cache.exists():
            fetched = json.loads(cache.read_text(encoding="utf-8"))
            status = "cached"
        else:
            fetched = fetch_rows_for_type(row.complaint_type, target)
            cache.write_text(json.dumps(fetched), encoding="utf-8")
            status = "fetched"

        all_rows.extend(fetched)

        print(f"  [{position:>2}/{len(types)}] {row.complaint_type[:40]:<40} "
              f"{len(fetched):>6,} of {available:>9,}  {status}", flush=True)

    frame = pd.DataFrame(all_rows)
    print(f"\nCollected {len(frame):,} rows, {len(frame.columns)} columns")
    return frame


def write_provenance(frame: pd.DataFrame) -> None:
    """Record exactly what was downloaded, for the reproducibility section."""
    provenance = {
        "dataset_name": "311 Service Requests from 2020 to Present",
        "source": "NYC Open Data",
        "dataset_id": config.NYC_DATASET_ID,
        "endpoint": config.NYC_ENDPOINT,
        "portal_url": (
            "https://data.cityofnewyork.us/Social-Services/"
            "311-Service-Requests-from-2020-to-Present/erm2-nwe9"
        ),
        "downloaded_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "date_filter_min": config.NYC_DATE_MIN,
        "top_n_complaint_types": config.NYC_TOP_N_TYPES,
        "rows_per_type_cap": config.NYC_ROWS_PER_TYPE,
        "rows_downloaded": int(len(frame)),
        "columns": list(frame.columns),
        "distinct_complaint_types": int(frame["complaint_type"].nunique()),
        "note": (
            "Public municipal service-request data. NOT university data and "
            "NOT confidential institutional complaint records."
        ),
    }

    path = config.DATA_RAW / "nyc311_provenance.json"
    path.write_text(json.dumps(provenance, indent=2), encoding="utf-8")
    print(f"Wrote provenance -> {path}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true",
                        help="re-download even if the raw file already exists")
    args = parser.parse_args()

    config.ensure_directories()

    if config.NYC_RAW_CSV.exists() and not args.force:
        existing = pd.read_csv(config.NYC_RAW_CSV, low_memory=False)
        print(f"{config.NYC_RAW_CSV} already exists with {len(existing):,} rows.")
        print("Pass --force to download again.")
        return 0

    started = time.time()
    frame = download()

    if frame.empty:
        print("ERROR: no rows downloaded.", file=sys.stderr)
        return 1

    # Guarantee a stable column order even if the API omits nulls for a type.
    for column in config.NYC_COLUMNS:
        if column not in frame.columns:
            frame[column] = pd.NA
    frame = frame[config.NYC_COLUMNS]

    frame.to_csv(config.NYC_RAW_CSV, index=False, encoding="utf-8")
    size_mb = config.NYC_RAW_CSV.stat().st_size / 1e6

    print(f"\nWrote {len(frame):,} rows -> {config.NYC_RAW_CSV} ({size_mb:.1f} MB)")
    write_provenance(frame)
    print(f"Elapsed: {time.time() - started:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
