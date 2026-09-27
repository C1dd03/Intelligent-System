"""Central configuration for the complaint classification and routing project.

Every tunable value used by any script lives here so that an experiment can be
reproduced exactly from this one file (see EXPERIMENT_CONFIG.md).
"""

from pathlib import Path

# --------------------------------------------------------------------------
# Paths
# --------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parents[1]

DATA_RAW = PROJECT_ROOT / "data" / "raw"
DATA_PROCESSED = PROJECT_ROOT / "data" / "processed"
MODELS_PRIMARY = PROJECT_ROOT / "models" / "primary"
MODELS_CFPB = PROJECT_ROOT / "models" / "cfpb"
REPORTS_METRICS = PROJECT_ROOT / "reports" / "metrics"
REPORTS_FIGURES = PROJECT_ROOT / "reports" / "figures"

# --------------------------------------------------------------------------
# Reproducibility
# --------------------------------------------------------------------------
SEED = 42

# --------------------------------------------------------------------------
# PRIMARY DATASET -- NYC 311 Service Requests from 2020 to Present
#
# Source : NYC Open Data, dataset id erm2-nwe9
# Portal : https://data.cityofnewyork.us/Social-Services/
#          311-Service-Requests-from-2020-to-Present/erm2-nwe9
#
# This is PUBLIC municipal service-request data. It is NOT university data and
# NOT confidential institutional complaint data. See README.md "Limitations".
# --------------------------------------------------------------------------
NYC_DATASET_ID = "erm2-nwe9"
NYC_ENDPOINT = f"https://data.cityofnewyork.us/resource/{NYC_DATASET_ID}.json"

# Restrict to a recent, schema-stable window rather than the full 22.5M-row
# 2020+ slice. Keeps the download manageable and the vocabulary current.
NYC_DATE_MIN = "2024-01-01T00:00:00"

# The raw pull takes the N highest-volume complaint types and caps rows per
# type. Capping at query time is what stops Illegal Parking (2.9M rows in the
# full slice) from swamping everything else.
NYC_TOP_N_TYPES = 60
NYC_ROWS_PER_TYPE = 6_000

# Socrata serves up to 50,000 rows per request. Each complaint type is fetched
# in ONE request, with no $order and no $offset.
#
# This is not an optimisation, it is a correctness requirement. Sorting forces
# Socrata to order the entire matching set before applying an offset, which is
# unusable at this scale -- measured on `Illegal Parking` (1,530,887 rows in
# the 2024+ window per the cached type counts), a
# single 2,000-row page took >120 s with `$order=unique_key` (timeout) and
# 96.1 s with `$order=:id`, versus 1.4 s with no sort. Offset paging without a sort is
# unsafe because rows can repeat or be skipped between pages, so the only sound
# option is to avoid paging entirely.
NYC_MAX_SINGLE_REQUEST = 50_000
NYC_REQUEST_TIMEOUT = 120      # seconds
NYC_MAX_RETRIES = 3

# Only these columns are downloaded. Narrower payload = faster pull, smaller
# file. Note what is and is NOT here -- see the leakage note below.
NYC_COLUMNS = [
    "unique_key",
    "created_date",
    "complaint_type",      # LABEL SOURCE -- never used as a feature
    "descriptor",          # feature
    "descriptor_2",        # feature
    "location_type",       # feature
    "agency",              # routing sanity-check only -- never a feature
    "agency_name",         # routing sanity-check only -- never a feature
    "borough",             # analysis only
    "status",              # analysis only
    "open_data_channel_type",
]

# Fields deliberately EXCLUDED from the download entirely, because they would
# leak the target if they ever reached the feature matrix:
#
#   resolution_description -- written AFTER the request is resolved and names
#                             the responding agency verbatim, e.g. "NYC Parks
#                             performed the work necessary to correct the
#                             condition." Knowing this is knowing the answer.
#
# complaint_type / agency / agency_name ARE downloaded because the label and
# the routing validation need them, but data_preparation.py guarantees they
# never enter complaint_text.
FEATURE_SOURCE_COLUMNS = ["descriptor", "descriptor_2", "location_type"]
LABEL_SOURCE_COLUMN = "complaint_type"
LEAKY_COLUMNS = ["complaint_type", "agency", "agency_name", "resolution_description"]

NYC_RAW_CSV = DATA_RAW / "nyc311_raw.csv"
NYC_CLEAN_CSV = DATA_PROCESSED / "nyc311_clean.csv"
NYC_INSPECTION_REPORT = REPORTS_METRICS / "nyc311_inspection.md"

# Cap applied to the FINAL modelling dataset, after grouping complaint types
# into service categories. Limits residual class imbalance.
MAX_ROWS_PER_CATEGORY = 25_000

# A grouped category must have at least this many rows to be kept.
MIN_ROWS_PER_CATEGORY = 1_000

# --------------------------------------------------------------------------
# Text preprocessing
# --------------------------------------------------------------------------
# Values that look like text but mean "missing" in this dataset. Found during
# the Phase 1 audit of the live API.
NULL_SENTINELS = {
    "", "n/a", "na", "none", "null", "unspecified", "(blank)", "blank",
    "other", "unknown", "not applicable", "-",
}

MIN_TEXT_LENGTH = 2  # rows whose normalised text is shorter are unusable

# --------------------------------------------------------------------------
# Feature extraction -- TF-IDF
# --------------------------------------------------------------------------
TFIDF_PARAMS = {
    "ngram_range": (1, 2),   # bigrams matter: "water leak" vs "water"
    "min_df": 2,             # drop hapax terms (typos, one-off strings)
    "sublinear_tf": True,    # 1+log(tf); damps repeated tokens
    "stop_words": "english", # sklearn's built-in list -- no NLTK download
    "strip_accents": "unicode",
}

# --------------------------------------------------------------------------
# Train / test methodology
# --------------------------------------------------------------------------
TEST_SIZE = 0.20

# Split A -- 80/20 hold-out grouped on complaint_text (no identical phrasing
#            spans the split). Measures the operational ceiling.
# Split B -- grouped on the raw descriptor string so that no descriptor text
#            appears in both train and test. Measures genuine word-level
#            generalisation rather than memorisation of a closed vocabulary.
SPLIT_NAMES = ("standard", "descriptor_disjoint")

# --------------------------------------------------------------------------
# Low-confidence fallback
# --------------------------------------------------------------------------
# Placeholder. The operating value is SELECTED EMPIRICALLY in Phase 5 by
# sweeping the threshold on a validation slice and recording the
# coverage/accuracy trade-off. Do not treat this default as a tuned result.
LOW_CONFIDENCE_THRESHOLD = 0.45
MANUAL_REVIEW_LABEL = "Needs Manual Review"

# --------------------------------------------------------------------------
# SECONDARY DATASET -- CFPB Consumer Complaint Database
#
# Used ONLY as an independent check that the same pipeline works on genuine
# consumer-written prose. It is a DIFFERENT DOMAIN (financial services) with
# DIFFERENT LABELS. It is never merged with NYC 311, never shares a vectorizer
# or a model, and is reported separately.
# --------------------------------------------------------------------------
CFPB_API = "https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/"
CFPB_BULK_CSV = "https://files.consumerfinance.gov/ccdb/complaints.csv.zip"
CFPB_DATE_MIN = "2024-01-01"
CFPB_ROWS_PER_PRODUCT = 8_000

# The archived snapshot is already class-capped at ~1,200 rows per product and
# totals ~8,100 rows, so this floor is set to keep all eight mapped categories
# (the smallest, Prepaid Card, has 244). It is not comparable to the primary
# dataset's floor -- different corpus, different scale.
CFPB_MIN_ROWS_PER_PRODUCT = 200
CFPB_RAW_CSV = DATA_RAW / "cfpb_raw.csv"
CFPB_CLEAN_CSV = DATA_PROCESSED / "cfpb_clean.csv"


def ensure_directories() -> None:
    """Create every output directory. Safe to call repeatedly."""
    for path in (
        DATA_RAW, DATA_PROCESSED, MODELS_PRIMARY, MODELS_CFPB,
        REPORTS_METRICS, REPORTS_FIGURES,
    ):
        path.mkdir(parents=True, exist_ok=True)
