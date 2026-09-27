"""Determine how to retrieve consumer narratives from the CFPB API.

WHY THIS EXISTS
---------------
The CFPB Consumer Complaint Database is the SECONDARY corpus for this project.
It is used to check that the same pipeline works on genuine consumer-written
prose, because the primary corpus (NYC 311) contains only controlled-vocabulary
picklist text.

During the project audit the API base endpoint was confirmed live and
returning records, but access to the narrative field was NOT confirmed: the
field-selector parameters returned HTTP 400 and CFPB's published field
documentation is outdated and omits narratives entirely.

So this probe resolves the question empirically before any CFPB work proceeds.
It tries each documented access route and reports what actually comes back.

IF NO ROUTE YIELDS NARRATIVE TEXT, THE CORRECT ACTION IS TO STOP AND REPORT.
Substituting the picklist fields (`issue`, `sub_issue`) and calling them prose
would recreate the exact problem this corpus exists to avoid.

Usage
-----
    python src/cfpb/probe_cfpb.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import config  # noqa: E402

TIMEOUT = 60
MAX_ATTEMPTS = 4

# Names the narrative has carried across the API and the CSV export.
NARRATIVE_FIELD_CANDIDATES = [
    "complaint_what_happened",
    "consumer_complaint_narrative",
    "Consumer complaint narrative",
    "narrative",
]


# Fields that hold long text but are NOT consumer narratives. Both are canned
# boilerplate selected by the company from a fixed list, so they repeat
# verbatim across thousands of records.
NOT_NARRATIVE_FIELDS = {
    "company_public_response",
    "company_response",
    "company_response_to_consumer",
}

MIN_NARRATIVE_WORDS = 25


def _looks_like_prose(value: object) -> bool:
    """A picklist value is a few words; a narrative is a paragraph."""
    return isinstance(value, str) and len(value.split()) >= MIN_NARRATIVE_WORDS


def _find_narrative_fields(sources: list[dict]) -> list[str]:
    """Identify fields that genuinely hold consumer-written narratives.

    Length alone is not enough -- `company_public_response` is long canned
    boilerplate and would pass a naive check. A real narrative also VARIES
    between records, so a field whose long values are identical across
    records is rejected.
    """
    candidates: dict[str, list[str]] = {}

    for source in sources:
        for key, value in source.items():
            if key in NOT_NARRATIVE_FIELDS:
                continue
            if _looks_like_prose(value):
                candidates.setdefault(key, []).append(value)

    confirmed = []
    for key, values in candidates.items():
        # Boilerplate repeats; genuine narratives differ.
        if len(set(values)) > 1 or len(values) == 1:
            confirmed.append(key)

    return sorted(confirmed)


def _try(description: str, params: dict) -> tuple[bool, dict | None]:
    """Issue one request and report what happened.

    Distinguishes a genuine negative ("the server answered and there was no
    narrative") from an inconclusive one ("we never reached the server"). Only
    the first is evidence about the dataset; treating a DNS or connection
    failure as a finding would be wrong.
    """
    print(f"\n-- {description}")
    print(f"   params: {params}")

    response = None
    last_error: Exception | None = None

    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = requests.get(config.CFPB_API, params=params,
                                    timeout=TIMEOUT)
            break
        except requests.RequestException as exc:
            last_error = exc
            if attempt < MAX_ATTEMPTS:
                delay = 2 ** attempt
                print(f"   network error ({exc.__class__.__name__}); "
                      f"retry {attempt}/{MAX_ATTEMPTS - 1} in {delay}s")
                time.sleep(delay)

    # One uniform record per attempt, so the saved probe JSON is genuine
    # per-route evidence (status code and field list), not just a tally.
    record: dict = {
        "params": params,
        "reachable": response is not None,
        "http_status": None,
        "records_returned": None,
        "fields_present": [],
        "narrative_field": None,
        "body_excerpt": None,
        "error": None,
    }

    if response is None:
        print(f"   UNREACHABLE after {MAX_ATTEMPTS} attempts: "
              f"{last_error.__class__.__name__}")
        print("   -> INCONCLUSIVE (network failure, not a dataset finding)")
        record["unreachable"] = True
        record["error"] = f"{last_error.__class__.__name__}: {last_error}"
        return False, record

    record["http_status"] = response.status_code
    print(f"   HTTP {response.status_code}")
    if response.status_code != 200:
        record["body_excerpt"] = response.text[:200]
        print(f"   body: {response.text[:200]}")
        return False, record

    try:
        payload = response.json()
    except json.JSONDecodeError:
        record["body_excerpt"] = response.text[:200]
        print(f"   not JSON; first 200 chars: {response.text[:200]}")
        return False, record

    hits = payload.get("hits", {}).get("hits", [])
    record["records_returned"] = len(hits)
    print(f"   records returned: {len(hits)}")
    if not hits:
        return False, record

    sources = [h.get("_source", {}) for h in hits]

    all_fields = sorted({k for s in sources for k in s})
    record["fields_present"] = all_fields
    print(f"   fields present: {all_fields}")

    # Report any known narrative field name that appeared, even if empty --
    # that tells us the field exists but was not populated for these records.
    present_candidates = [f for f in NARRATIVE_FIELD_CANDIDATES if f in all_fields]
    if present_candidates:
        print(f"   known narrative field names present: {present_candidates}")

    prose_fields = _find_narrative_fields(sources)

    if prose_fields:
        print(f"   *** CONSUMER NARRATIVE FOUND in: {prose_fields}")
        for source in sources:
            for field in prose_fields:
                if _looks_like_prose(source.get(field)):
                    sample = " ".join(str(source[field]).split())[:300]
                    print(f"   sample [{field}]: {sample}...")
                    record["narrative_field"] = field
                    record["sample"] = sample
                    record["all_fields"] = all_fields
                    return True, record

    print("   no consumer-narrative field in these records "
          "(canned company responses are excluded)")
    return False, record


def check_csv_export() -> list[str] | None:
    """Check the search endpoint's CSV export, which has its own column set.

    Uses a one-day window because the export ignores `size` and would otherwise
    stream the entire matching set.
    """
    print("\n-- CSV export route (one-day window)")
    params = {
        "format": "csv",
        "date_received_min": "2026-09-01",
        "date_received_max": "2026-09-02",
        "has_narrative": "true",
    }
    print(f"   params: {params}")

    try:
        response = requests.get(config.CFPB_API, params=params, timeout=180)
    except requests.RequestException as exc:
        print(f"   UNREACHABLE: {exc.__class__.__name__}")
        return None

    print(f"   HTTP {response.status_code}, {len(response.content):,} bytes")
    if not response.ok:
        print(f"   body: {response.text[:200]}")
        return None

    lines = response.text.splitlines()
    if not lines:
        print("   empty response")
        return None

    columns = [c.strip() for c in lines[0].split(",")]
    print(f"   rows: {len(lines) - 1:,}")
    print(f"   columns ({len(columns)}): {columns}")

    narrative = [c for c in columns
                 if "narrative" in c.lower() or "what happened" in c.lower()]
    if narrative:
        print(f"   *** narrative column present: {narrative}")
    else:
        print("   no narrative column in the CSV export either")

    return columns


def main() -> int:
    print("=" * 72)
    print("CFPB narrative-access probe")
    print(f"Endpoint: {config.CFPB_API}")
    print("=" * 72)

    attempts = [
        ("baseline -- no filters",
         {"size": 5}),

        ("has_narrative filter",
         {"size": 5, "has_narrative": "true"}),

        ("narrative filter + explicit date window",
         {"size": 5, "has_narrative": "true",
          "date_received_min": config.CFPB_DATE_MIN}),

        ("search restricted to the narrative field",
         {"size": 5, "search_term": "account",
          "field": "complaint_what_happened"}),

        ("search across all fields",
         {"size": 5, "search_term": "account", "field": "all"}),

        ("narrative filter, single product",
         {"size": 5, "has_narrative": "true", "product": "Mortgage"}),
    ]

    csv_columns = check_csv_export()

    findings = []
    attempt_records = []
    unreachable = 0
    answered = 0

    for description, params in attempts:
        found, detail = _try(description, params)
        attempt_records.append(detail)
        if found:
            findings.append(detail)
            break
        if detail and detail.get("unreachable"):
            unreachable += 1
        else:
            answered += 1

    print("\n" + "=" * 72)
    result: dict

    if not findings and answered == 0:
        # Every attempt failed at the transport layer. This says nothing about
        # the dataset and must not be recorded as a finding.
        print("RESULT: INCONCLUSIVE -- the server was never reached "
              f"({unreachable} network failures, 0 HTTP responses).")
        print("This is a connectivity problem, NOT evidence about the data.")
        print("Re-run when the network is stable.")
        print("=" * 72)

        config.ensure_directories()
        path = config.REPORTS_METRICS / "cfpb_access_probe.json"
        path.write_text(json.dumps({
            "narrative_accessible": None,
            "status": "inconclusive_network_failure",
            "http_responses_received": 0,
            "network_failures": unreachable,
            "json_api_attempts": attempt_records,
            "note": "No conclusion may be drawn. Re-run when the network is stable.",
        }, indent=2), encoding="utf-8")
        print(f"\nWrote probe result -> {path}")
        return 3

    if findings:
        detail = findings[0]
        print("RESULT: narratives ARE reachable via the API.")
        print(f"  field  : {detail['narrative_field']}")
        print(f"  params : {detail['params']}")
        result = {
            "narrative_accessible": True,
            "access_route": "api",
            "narrative_field": detail["narrative_field"],
            "working_params": detail["params"],
            "sample": detail["sample"],
        }
    else:
        print("RESULT: no narrative text reachable through the API attempts above.")
        print()
        print("Next route to try is the bulk CSV export:")
        print(f"  {config.CFPB_BULK_CSV}")
        print("It is a large file, so it is NOT downloaded automatically here.")
        print()
        print("If the bulk export also carries no narratives, STOP. Do not fall")
        print("back to `issue`/`sub_issue` -- those are picklists, and using")
        print("them would defeat the purpose of this secondary corpus.")
        result = {
            "narrative_accessible": False,
            "access_route": None,
            "http_responses_received": answered,
            "network_failures": unreachable,
            "json_api_attempts": attempt_records,
            "csv_export_columns": csv_columns,
            "bulk_export_url": config.CFPB_BULK_CSV,
            "explanation": (
                "The CFPB ceased publishing consumer complaint narratives on "
                "2026-08-14; previously published narratives moved to its FOIA "
                "Reading Room. See https://www.consumerfinance.gov/about-us/"
                "newsroom/the-cfpb-to-cease-discretionary-publication-of-"
                "complaint-narratives-and-visualizations/"
            ),
            "bulk_export_checked_separately": (
                "download_cfpb.py previously downloaded the 345 MB bulk export "
                "and its gate confirmed the same 15 columns with no narrative "
                "field."
            ),
            "action_taken": (
                "Use a pre-cessation ARCHIVED SNAPSHOT for the secondary "
                "check. Do NOT substitute Issue/Sub-issue picklists."
            ),
            "caveat": (
                f"{unreachable} of {len(attempts)} attempts never reached the "
                f"server. Only the {answered} that returned HTTP responses are "
                f"evidence." if unreachable else None
            ),
        }

    print("=" * 72)

    config.ensure_directories()
    path = config.REPORTS_METRICS / "cfpb_access_probe.json"
    path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(f"\nWrote probe result -> {path}")

    return 0 if result["narrative_accessible"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
