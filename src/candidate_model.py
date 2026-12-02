"""Candidate models V1-V3 beside the deployed one. EVALUATION ONLY.

Nothing here replaces or changes the deployed model (models/primary/), its
metadata, the 0.65 threshold, the 10 categories, the routing table,
preprocessing, the prepared data or the application. Deploying a candidate is
a separate task that needs the owner's approval. The data is public NYC 311
service-request data. It is NOT university data.

Variants (approved decision U7, fixed in advance; no other search)
-------------------------------------------------------------------
    V0  the deployed model, unchanged: the baseline (not built here).
    V1  the current word features plus character n-grams. The pipeline step
        "features" is a FeatureUnion of
            "tfidf": TfidfVectorizer(**config.TFIDF_PARAMS)
            "chars": TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5),
                     min_df=2, sublinear_tf=True, strip_accents="unicode")
    V2  the current word features ("tfidf" step, as deployed), trained on text
        augmented with the resident vocabulary (U8).
    V3  the V1 features with the U8 augmentation.
Every variant uses train_models.build_models()["linear_svm"] (class_weight
balanced, random_state 42). Calibrated, it is wrapped exactly as
finalize_model.py does: CalibratedClassifierCV(method="sigmoid",
cv=finalize_model.CALIBRATION_FOLDS). A saved pipeline holds only scikit-learn
objects (checked), so the ML service could load it later unchanged.

Resident vocabulary augmentation (U8), training time only
----------------------------------------------------------
src/resident_vocabulary.py is knowledge added by hand. For each distinct
complaint_text with n rows, m = floor(0.30 * n + 0.5) rows, chosen with the
seed, get 2-4 of that row's complaint-type terms appended (chosen with the
seed, no repeats). Row count, labels, groups and complaint types stay the same.
It is applied only to the data being fitted: never to test data, the
benchmark or prediction.

Commands
--------
    python src/candidate_model.py guard --variant V1
        U9 step 1 for one variant: fit it uncalibrated on split B's training
        part (train_models.split_descriptor_disjoint; augmented for V2/V3),
        score split B's test part, write
        reports/metrics/candidate_guard__<V>.json. One fit per process, so an
        outer time limit applies to each fit.
    python src/candidate_model.py guard --report
        Combines the three variant records into
        reports/metrics/candidate_guard.md and .json. A variant passes when its
        macro-F1 is at least 0.7878 (the deployed model's split-B 0.8078 minus
        0.02). For V2 and V3 the guard is optimistic (the word lists are written
        per complaint type and split B tests unseen descriptors of those same
        types), so it is only a check for regressions.
    python src/candidate_model.py refit --variant V2
        U9 step 2 for a passing variant: fit it calibrated on all 203,000 rows
        and save models/candidates/<V>/complaint_pipeline.joblib with
        candidate_metadata.json. Checks that predict.ComplaintRouter loads it
        and that its pickle holds only scikit-learn, numpy and scipy objects.
    python src/candidate_model.py select
        U9 step 3: reads the development-half reports written by
        src/benchmark_evaluation.py --model, applies the selection rule
        (highest development macro-F1, and at least 0.03 above the deployed
        model's) and writes reports/metrics/candidate_selection.md and .json.

No command overwrites an existing output.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import pickle
import platform
import sys
import time
import warnings
from datetime import datetime, timezone
from fractions import Fraction
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.calibration import CalibratedClassifierCV
from sklearn.exceptions import ConvergenceWarning
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import precision_recall_fscore_support
from sklearn.pipeline import FeatureUnion, Pipeline

import config
import evaluate_models
import finalize_model
import resident_vocabulary
import routing
import train_models

# --------------------------------------------------------------------------
# Fixed settings (approved decisions U7-U10)
# --------------------------------------------------------------------------
VARIANTS = ("V1", "V2", "V3")
CHAR_VARIANTS = ("V1", "V3")
AUGMENTED_VARIANTS = ("V2", "V3")
DESCRIPTIONS = {
    "V1": "word TF-IDF + character n-grams (char_wb 3-5)",
    "V2": "word TF-IDF, trained on text augmented with the hand-written resident vocabulary",
    "V3": "word TF-IDF + character n-grams, trained on augmented text",
}
CHAR_PARAMS = {"analyzer": "char_wb", "ngram_range": (3, 5), "min_df": 2,
               "sublinear_tf": True, "strip_accents": "unicode"}
AUGMENT_FRACTION = 0.30
TERMS_PER_ROW = (2, 4)                       # inclusive

SPLIT_B_F1 = 0.8078                          # deployed model, split B (model_comparison.csv)
GUARD_MARGIN = 0.02
GUARD_MIN_F1 = round(SPLIT_B_F1 - GUARD_MARGIN, 4)   # 0.7878
SELECTION_MARGIN = 0.03
THRESHOLD = 0.65                             # copied, never tuned here
CONFIDENCE_TYPE = "calibrated_probability"

ALLOWED_PICKLE_ROOTS = ("sklearn", "numpy", "scipy")
NOTES = ["Candidate only, NOT deployed.", "Trained on public NYC 311 data. NOT university data."]

CANDIDATES_DIR = config.PROJECT_ROOT / "models" / "candidates"
VOCABULARY_FILE = Path(resident_vocabulary.__file__).resolve()
PRIMARY_METADATA = config.MODELS_PRIMARY / "model_metadata.json"
RECORDED_SPLIT_B = config.MODELS_PRIMARY / "predictions__descriptor_disjoint.csv"
COMPARISON_CSV = config.REPORTS_METRICS / "model_comparison.csv"
GUARD_MD = config.REPORTS_METRICS / "candidate_guard.md"
GUARD_JSON = config.REPORTS_METRICS / "candidate_guard.json"
SELECTION_MD = config.REPORTS_METRICS / "candidate_selection.md"
SELECTION_JSON = config.REPORTS_METRICS / "candidate_selection.json"
MODEL_NAME = "complaint_pipeline.joblib"
METADATA_NAME = "candidate_metadata.json"
THRESHOLD_GRID = np.round(np.arange(0.0, 0.96, 0.05), 2)   # finalize_model.tune_threshold's grid


def guard_part_path(variant: str) -> Path:
    return config.REPORTS_METRICS / f"candidate_guard__{variant}.json"


def _check_variant(variant: str) -> None:
    if variant not in VARIANTS:
        raise ValueError(f"unknown variant {variant!r}; expected one of {VARIANTS}")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256_file(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _plain(value):
    """JSON-ready copy: tuples to lists, numpy scalars to Python."""
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        return float(value)
    if isinstance(value, np.bool_):
        return bool(value)
    return value


def _write_new(path: Path, text: str) -> None:
    if path.exists():
        raise SystemExit(f"refusing to overwrite {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


# --------------------------------------------------------------------------
# Pipelines
# --------------------------------------------------------------------------
def build_pipeline(variant: str, calibrated: bool = True) -> Pipeline:
    """The fixed pipeline for a variant (U7). Only scikit-learn objects."""
    _check_variant(variant)
    words = TfidfVectorizer(**config.TFIDF_PARAMS)
    if variant in CHAR_VARIANTS:
        features = ("features", FeatureUnion([("tfidf", words),
                                              ("chars", TfidfVectorizer(**CHAR_PARAMS))]))
    else:
        features = ("tfidf", words)
    classifier = train_models.build_models()["linear_svm"]
    if calibrated:
        classifier = CalibratedClassifierCV(classifier, method="sigmoid",
                                            cv=finalize_model.CALIBRATION_FOLDS)
    return Pipeline([features, ("clf", classifier)])


def vectorizers(pipeline: Pipeline) -> dict[str, TfidfVectorizer]:
    steps = pipeline.named_steps
    if "features" in steps:
        return dict(steps["features"].transformer_list)
    return {"tfidf": steps["tfidf"]}


def vocabulary_sizes(pipeline: Pipeline) -> dict[str, int | None]:
    found = vectorizers(pipeline)
    return {"word": len(found["tfidf"].vocabulary_),
            "chars": len(found["chars"].vocabulary_) if "chars" in found else None}


# --------------------------------------------------------------------------
# Augmentation (U8)
# --------------------------------------------------------------------------
def augmented_row_count(n: int, fraction: float = AUGMENT_FRACTION) -> int:
    """m = floor(fraction * n + 0.5), computed exactly (0.30 read as 3/10)."""
    return math.floor(Fraction(str(fraction)) * n + Fraction(1, 2))


def augment(frame: pd.DataFrame, terms, fraction: float = AUGMENT_FRACTION,
            seed: int = config.SEED) -> pd.DataFrame:
    """A new frame in which, for each distinct complaint_text with n rows,
    floor(fraction * n + 0.5) rows chosen with the seed have 2-4 of their
    complaint type's terms appended (chosen with the seed, no repeats).

    Row count, order, index, labels, groups and complaint types are unchanged,
    and the input frame is not modified.
    """
    pools = {t: tuple(v) for t, v in terms.items()}
    types = frame["complaint_type_raw"].astype(str).to_numpy()
    missing = sorted(set(types) - set(pools))
    if missing:
        raise ValueError(f"complaint types without terms: {missing}")
    short = sorted(t for t in set(types) if len(set(pools[t])) < TERMS_PER_ROW[0]
                   or len(set(pools[t])) != len(pools[t]))
    if short:
        raise ValueError(f"complaint types with fewer than {TERMS_PER_ROW[0]} distinct terms "
                         f"or a repeated term: {short}")

    texts = frame["complaint_text"].astype(str).to_numpy()
    new_texts = texts.astype(object).copy()
    rng = np.random.default_rng(seed)
    positions = pd.Series(np.arange(len(texts))).groupby(texts, sort=True).indices
    for text in sorted(positions):
        rows = np.sort(np.asarray(positions[text]))
        m = augmented_row_count(len(rows), fraction)
        if m == 0:
            continue
        chosen = rows[np.sort(rng.choice(len(rows), size=m, replace=False))]
        for p in chosen:
            pool = pools[types[p]]
            k = int(rng.integers(TERMS_PER_ROW[0], min(TERMS_PER_ROW[1], len(pool)) + 1))
            picked = rng.choice(len(pool), size=k, replace=False)
            new_texts[p] = text + " " + " ".join(pool[i] for i in picked)

    out = frame.copy()
    out["complaint_text"] = new_texts
    return out


def augmentation_summary(original: pd.DataFrame, augmented: pd.DataFrame) -> dict:
    changed = original["complaint_text"].astype(str).to_numpy() != augmented["complaint_text"].to_numpy()
    return {"rows": int(len(original)), "rows_augmented": int(changed.sum()),
            "share_augmented": round(float(changed.mean()), 6) if len(original) else None,
            "distinct_texts": int(original["complaint_text"].nunique()),
            "distinct_texts_with_augmented_rows":
                int(original.loc[changed, "complaint_text"].nunique())}


# --------------------------------------------------------------------------
# Pickle content check
# --------------------------------------------------------------------------
def pickle_globals(obj) -> list[str]:
    """Every module.name a standard pickle of obj refers to (recorded while
    unpickling it again), sorted."""
    found: set[tuple[str, str]] = set()

    class _Recorder(pickle.Unpickler):
        def find_class(self, module, name):
            found.add((module, name))
            return super().find_class(module, name)

    _Recorder(io.BytesIO(pickle.dumps(obj, protocol=pickle.HIGHEST_PROTOCOL))).load()
    return sorted(f"{module}.{name}" for module, name in found)


def pickle_check(obj) -> dict:
    classes = pickle_globals(obj)
    outside = [c for c in classes if c.split(".")[0] not in ALLOWED_PICKLE_ROOTS]
    return {"module_roots": sorted({c.split(".")[0] for c in classes}),
            "outside_sklearn_numpy_scipy": outside,
            "only_sklearn_numpy_scipy": not outside,
            "classes": classes}


# --------------------------------------------------------------------------
# Data
# --------------------------------------------------------------------------
def load_frame(path: Path = config.NYC_CLEAN_CSV) -> pd.DataFrame:
    """The prepared data, read exactly as train_models.main reads it."""
    frame = pd.read_csv(path)
    frame["complaint_text"] = frame["complaint_text"].astype(str)
    frame["descriptor_group"] = frame["descriptor_group"].fillna("__missing__").astype(str)
    return frame


def _per_category(y_true, y_pred, labels) -> list[dict]:
    p, r, f, s = precision_recall_fscore_support(y_true, y_pred, labels=labels, zero_division=0)
    return [{"category": c, "precision": round(float(p[i]), 4), "recall": round(float(r[i]), 4),
             "f1": round(float(f[i]), 4), "support": int(s[i])} for i, c in enumerate(labels)]


def _fit_timed(pipeline: Pipeline, x, y) -> dict:
    started_at = _now()
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", ConvergenceWarning)
        start = time.perf_counter()
        pipeline.fit(x, y)
        seconds = time.perf_counter() - start
    messages = sorted({f"{w.category.__name__}: {w.message}" for w in caught})
    return {"fit_started_at_utc": started_at, "fit_finished_at_utc": _now(),
            "fit_seconds": round(seconds, 1),
            "convergence_warnings": sum(issubclass(w.category, ConvergenceWarning) for w in caught),
            "warning_messages": messages[:10]}


# --------------------------------------------------------------------------
# Guard (U9 step 1)
# --------------------------------------------------------------------------
def run_guard_variant(variant: str) -> dict:
    _check_variant(variant)
    out_path = guard_part_path(variant)
    if out_path.exists():
        raise SystemExit(f"refusing to overwrite {out_path}")
    frame = load_frame()
    print(f"[{_now()}] guard {variant}: split B (descriptor-disjoint)", flush=True)
    train, test = train_models.split_descriptor_disjoint(frame)
    split = train_models.verify_split("descriptor_disjoint", train, test)

    recorded = pd.read_csv(RECORDED_SPLIT_B)
    recorded = recorded.loc[recorded["model"] == "linear_svm", "y_true"].to_numpy()
    same_split = bool(len(recorded) == len(test) and (recorded == test["category"].to_numpy()).all())
    if not same_split:
        raise SystemExit("refusing: split B's test part differs from the recorded split-B predictions")

    fit_part, augmentation = train, None
    if variant in AUGMENTED_VARIANTS:
        fit_part = augment(train, resident_vocabulary.TERMS)
        augmentation = augmentation_summary(train, fit_part)
        print(f"  augmented {augmentation['rows_augmented']:,} of {len(train):,} training rows", flush=True)

    pipeline = build_pipeline(variant, calibrated=False)
    print(f"[{_now()}] guard {variant}: fitting on {len(fit_part):,} rows", flush=True)
    timing = _fit_timed(pipeline, fit_part["complaint_text"], fit_part["category"])
    print(f"[{_now()}] guard {variant}: fit {timing['fit_seconds']} s", flush=True)

    start = time.perf_counter()
    predicted = pipeline.predict(test["complaint_text"])
    predict_seconds = round(time.perf_counter() - start, 1)
    metrics = evaluate_models.compute_metrics(test["category"], predicted)
    labels = sorted(frame["category"].unique())
    record = {
        "variant": variant, "description": DESCRIPTIONS[variant], "created_at_utc": _now(),
        "split": "descriptor_disjoint (train_models.split_descriptor_disjoint, seed 42)",
        "train_rows": int(len(train)), "test_rows": int(len(test)),
        "test_matches_recorded_split_b": same_split,
        "test_descriptor_overlap": split["descriptor_overlap"],
        "test_text_overlap": split["complaint_text_overlap"],
        "augmentation": augmentation,
        "resident_vocabulary_sha256": sha256_file(VOCABULARY_FILE) if augmentation else None,
        "calibrated": False,
        **timing, "predict_seconds": predict_seconds,
        "vocabulary_sizes": vocabulary_sizes(pipeline),
        "accuracy": round(float(metrics["accuracy"]), 4),
        "f1_macro": round(float(metrics["f1_macro"]), 4),
        "precision_macro": round(float(metrics["precision_macro"]), 4),
        "recall_macro": round(float(metrics["recall_macro"]), 4),
        "f1_macro_unrounded": float(metrics["f1_macro"]),
        "guard_min_f1": GUARD_MIN_F1,
        "passes": bool(metrics["f1_macro"] >= GUARD_MIN_F1),
        "per_category": _per_category(test["category"], predicted, labels),
        "scikit_learn": sklearn.__version__, "python": platform.python_version(),
    }
    _write_new(out_path, json.dumps(_plain(record), indent=2) + "\n")
    print(f"guard {variant}: accuracy {record['accuracy']:.4f}, macro-F1 {record['f1_macro']:.4f} "
          f"-> {'PASS' if record['passes'] else 'FAIL'} (needs >= {GUARD_MIN_F1}); wrote {out_path.name}",
          flush=True)
    return record


def _baseline_split_b() -> dict:
    """The deployed model's split-B record (Linear SVM, uncalibrated), read
    from the saved artifacts; nothing is refitted."""
    comparison = pd.read_csv(COMPARISON_CSV)
    row = comparison[(comparison["split"] == "descriptor_disjoint")
                     & (comparison["model"] == "linear_svm")].iloc[0]
    recorded = pd.read_csv(RECORDED_SPLIT_B)
    recorded = recorded[recorded["model"] == "linear_svm"]
    labels = sorted(recorded["y_true"].unique())
    return {"variant": "V0", "description": "deployed configuration (word TF-IDF), split-B record",
            "accuracy": round(float(row["accuracy"]), 4), "f1_macro": round(float(row["f1_macro"]), 4),
            "fit_seconds": float(row["fit_seconds"]),
            "per_category": _per_category(recorded["y_true"], recorded["y_pred"], labels)}


def write_guard_report() -> dict:
    records = {}
    for variant in VARIANTS:
        path = guard_part_path(variant)
        if not path.exists():
            raise SystemExit(f"refusing: {path.name} is missing; run guard --variant {variant}")
        records[variant] = json.loads(path.read_text(encoding="utf-8"))
    for path in (GUARD_MD, GUARD_JSON):
        if path.exists():
            raise SystemExit(f"refusing to overwrite {path}")
    baseline = _baseline_split_b()
    payload = {"created_at_utc": _now(), "rule": f"macro-F1 >= {GUARD_MIN_F1} "
               f"(deployed split-B {SPLIT_B_F1} minus {GUARD_MARGIN})",
               "guard_min_f1": GUARD_MIN_F1, "baseline": baseline, "variants": records,
               "passing": [v for v in VARIANTS if records[v]["passes"]]}

    def fmt_vocab(r):
        v = r["vocabulary_sizes"]
        return f"{v['word']:,}" + (f" + {v['chars']:,} char" if v["chars"] is not None else "")

    md = ["# Candidate guard: split B (descriptor-disjoint), uncalibrated", "",
          f"Written {payload['created_at_utc']} by `src/candidate_model.py guard --report` from "
          "`candidate_guard__V1.json`, `__V2.json` and `__V3.json`. Evaluation only: nothing is deployed. "
          "Public NYC 311 service-request data, not university data.", "",
          "## What was run", "",
          "- Each candidate was fitted **uncalibrated** on split B's training part "
          f"({records['V1']['train_rows']:,} rows, `train_models.split_descriptor_disjoint`, seed 42) and scored "
          f"on its test part ({records['V1']['test_rows']:,} rows). The test part is the recorded split B "
          "(its labels equal `models/primary/predictions__descriptor_disjoint.csv` row for row; descriptor "
          "overlap 0, text overlap 0).",
          "- V2 and V3 were trained on the training part augmented with the hand-written resident vocabulary "
          "(`src/resident_vocabulary.py`, knowledge added by hand); the test part was not augmented.",
          f"- Rule (U9): a candidate passes if its macro-F1 is at least **{GUARD_MIN_F1}**, the deployed "
          f"model's split-B {SPLIT_B_F1} minus {GUARD_MARGIN}.",
          "- **For V2 and V3 the guard is optimistic.** The word lists are written per complaint type, and "
          "split B tests unseen descriptors of those same types, so the appended terms can carry the label "
          "into held-out descriptors. It is reported only as a check for regressions, not as evidence of "
          "generalisation.",
          "- Fits ran one at a time, one fit per process, each under a 60-minute limit.", "",
          "## Results", ""]
    md += ["| Model | Features | Augmented | Accuracy | Macro-F1 | Passes | Fit (s) | Vocabulary (word + char) |",
           "|---|---|---|---|---|---|---|---|",
           f"| V0 (deployed configuration, split-B record) | word | no | {baseline['accuracy']:.4f} | "
           f"{baseline['f1_macro']:.4f} | reference | {baseline['fit_seconds']:.1f} | – |"]
    for v in VARIANTS:
        r = records[v]
        md.append(f"| {v} | {'word + char' if v in CHAR_VARIANTS else 'word'} | "
                  f"{'yes' if v in AUGMENTED_VARIANTS else 'no'} | {r['accuracy']:.4f} | {r['f1_macro']:.4f} | "
                  f"{'**yes**' if r['passes'] else '**no**'} | {r['fit_seconds']:.1f} | {fmt_vocab(r)} |")
    md += ["", f"Passing: {', '.join(payload['passing']) or 'none'}.", "",
           "## Per-category F1 on split B", ""]
    cats = [c["category"] for c in baseline["per_category"]]
    md += ["| Category | V0 | " + " | ".join(VARIANTS) + " |", "|---|---|" + "---|" * len(VARIANTS)]
    for i, c in enumerate(cats):
        md.append(f"| {c} | {baseline['per_category'][i]['f1']:.4f} | "
                  + " | ".join(f"{records[v]['per_category'][i]['f1']:.4f}" for v in VARIANTS) + " |")
    md += ["", "## Fits", ""]
    md += ["| Variant | Started (UTC) | Fit (s) | Predict (s) | Convergence warnings | Rows fitted | Rows augmented |",
           "|---|---|---|---|---|---|---|"]
    for v in VARIANTS:
        r = records[v]
        aug = r["augmentation"]
        md.append(f"| {v} | {r['fit_started_at_utc']} | {r['fit_seconds']:.1f} | {r['predict_seconds']:.1f} | "
                  f"{r['convergence_warnings']} | {r['train_rows']:,} | "
                  + (f"{aug['rows_augmented']:,} ({100 * aug['share_augmented']:.1f}%) in "
                     f"{aug['distinct_texts_with_augmented_rows']:,} of {aug['distinct_texts']:,} texts"
                     if aug else "–") + " |")
    md += ["", f"scikit-learn {records['V1']['scikit_learn']}, Python {records['V1']['python']}. "
           "V0's fit time is the recorded split-B Linear SVM fit (`model_comparison.csv`); it was not refitted."]
    _write_new(GUARD_JSON, json.dumps(_plain(payload), indent=2) + "\n")
    _write_new(GUARD_MD, "\n".join(md) + "\n")
    print(f"wrote {GUARD_MD.name} and {GUARD_JSON.name}; passing: {payload['passing'] or 'none'}")
    return payload


# --------------------------------------------------------------------------
# Refit (U9 step 2)
# --------------------------------------------------------------------------
def run_refit(variant: str) -> dict:
    _check_variant(variant)
    if not GUARD_JSON.exists():
        raise SystemExit(f"refusing: {GUARD_JSON.name} is missing; run the guard first")
    guard = json.loads(GUARD_JSON.read_text(encoding="utf-8"))
    if variant not in guard["passing"]:
        raise SystemExit(f"refusing: {variant} did not pass the guard")
    out_dir = CANDIDATES_DIR / variant
    model_path, metadata_path = out_dir / MODEL_NAME, out_dir / METADATA_NAME
    existing = [p.name for p in (model_path, metadata_path) if p.exists()]
    if existing:
        raise SystemExit(f"refusing to overwrite {existing} in {out_dir}")

    primary = json.loads(PRIMARY_METADATA.read_text(encoding="utf-8"))
    threshold = primary["low_confidence_threshold"]
    if threshold != THRESHOLD:
        raise SystemExit(f"refusing: the deployed threshold is {threshold}, not {THRESHOLD}")

    frame = load_frame()
    fit_frame, augmentation = frame, None
    if variant in AUGMENTED_VARIANTS:
        fit_frame = augment(frame, resident_vocabulary.TERMS)
        augmentation = augmentation_summary(frame, fit_frame)
        print(f"  augmented {augmentation['rows_augmented']:,} of {len(frame):,} rows", flush=True)

    pipeline = build_pipeline(variant, calibrated=True)
    print(f"[{_now()}] refit {variant}: calibrated fit on {len(fit_frame):,} rows", flush=True)
    timing = _fit_timed(pipeline, fit_frame["complaint_text"], fit_frame["category"])
    print(f"[{_now()}] refit {variant}: fit {timing['fit_seconds']} s", flush=True)

    out_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, model_path)
    artifact_sha = sha256_file(model_path)
    categories = [str(c) for c in pipeline.classes_]
    loaded = joblib.load(model_path)
    pickled = pickle_check(loaded)
    if not pickled["only_sklearn_numpy_scipy"]:
        raise SystemExit(f"refusing: the saved pipeline refers to {pickled['outside_sklearn_numpy_scipy']}")

    g = guard["variants"][variant]
    metadata = {
        "variant": variant, "description": DESCRIPTIONS[variant],
        "notes": NOTES,
        "created_at_utc": _now(),
        "artifact": model_path.relative_to(config.PROJECT_ROOT).as_posix(),
        "artifact_sha256": artifact_sha,
        "selected_model": "linear_svm",
        "classifier": "train_models.build_models()['linear_svm']: LinearSVC(class_weight='balanced', "
                      "random_state=42)",
        "calibrated": True,
        "calibration_method": f"sigmoid (Platt scaling) via CalibratedClassifierCV, "
                              f"cv={finalize_model.CALIBRATION_FOLDS} (as finalize_model.py)",
        "confidence_type": CONFIDENCE_TYPE,
        "low_confidence_threshold": threshold,
        "threshold_note": "Copied unchanged from models/primary/model_metadata.json. Not tuned or changed.",
        "pipeline_steps": [name for name, _ in pipeline.steps],
        "tfidf_params": config.TFIDF_PARAMS,
        "char_params": CHAR_PARAMS if variant in CHAR_VARIANTS else None,
        "augmentation": {
            "applied": variant in AUGMENTED_VARIANTS,
            "fraction": AUGMENT_FRACTION, "terms_per_row": list(TERMS_PER_ROW), "seed": config.SEED,
            "rule": "per distinct complaint_text with n rows, floor(0.30 * n + 0.5) rows get 2-4 of "
                    "their complaint type's terms appended; training time only",
            "vocabulary": "src/resident_vocabulary.py (knowledge added by hand)",
            **(augmentation or {}),
        },
        "resident_vocabulary_sha256": sha256_file(VOCABULARY_FILE),
        "seed": config.SEED,
        "training_rows": int(len(frame)),
        "categories": categories,
        "routing_check": routing.validate_against(categories),
        "vocabulary_sizes": vocabulary_sizes(pipeline),
        **timing,
        "guard": {"split": "descriptor_disjoint, uncalibrated", "accuracy": g["accuracy"],
                  "f1_macro": g["f1_macro"], "guard_min_f1": GUARD_MIN_F1, "passes": g["passes"],
                  "fit_seconds": g["fit_seconds"],
                  "optimistic": variant in AUGMENTED_VARIANTS},
        "pickle_check": {k: v for k, v in pickled.items() if k != "classes"},
        "pickle_classes": pickled["classes"],
        "scikit_learn": sklearn.__version__, "python": platform.python_version(),
        "dataset_note": "Trained on public NYC 311 municipal service-request data. NOT university "
                        "data and NOT confidential institutional complaints.",
    }
    metadata_path.write_text(json.dumps(_plain(metadata), indent=2) + "\n", encoding="utf-8")

    import predict   # the class the ML service uses
    router = predict.ComplaintRouter(model_path=model_path, metadata_path=metadata_path)
    sample = router.predict("there is a pothole in front of my house")
    load_check = {
        "loaded_by": "predict.ComplaintRouter(model_path=..., metadata_path=...)",
        "threshold": router.threshold, "confidence_type": router.confidence_type,
        "categories_sorted": list(router.categories) == sorted(router.categories),
        "categories": len(router.categories),
        "has_predict_proba": hasattr(router.pipeline, "predict_proba"),
        "sample_prediction_confidence_type": sample["confidence_type"],
    }
    if not (router.threshold == THRESHOLD and router.confidence_type == CONFIDENCE_TYPE
            and load_check["categories_sorted"] and load_check["has_predict_proba"]
            and sample["confidence_type"] == CONFIDENCE_TYPE):
        raise SystemExit(f"refusing: the router check failed: {load_check}")
    metadata["load_check"] = load_check
    metadata_path.write_text(json.dumps(_plain(metadata), indent=2) + "\n", encoding="utf-8")
    print(f"saved {model_path.relative_to(config.PROJECT_ROOT)} (sha256 {artifact_sha}) and "
          f"{METADATA_NAME}; pickle modules {pickled['module_roots']}; router check passed", flush=True)
    return metadata


# --------------------------------------------------------------------------
# Selection (U9 step 3)
# --------------------------------------------------------------------------
def _dev_paths(name: str) -> tuple[Path, Path]:
    stem = config.REPORTS_METRICS / f"benchmark_v1_{name}__dev"
    return stem.with_suffix(".json"), Path(f"{stem}__items.csv")


def threshold_curve(items: pd.DataFrame) -> list[dict]:
    """Exploratory: coverage and accuracy on answered for in-scope items, on
    finalize_model.tune_threshold's 0.00-0.95 grid. Nothing is chosen."""
    ins = items[items["category"] != "none"]
    confidence = pd.to_numeric(ins["confidence"], errors="coerce").fillna(-1).to_numpy()
    correct = (ins["predicted_category"] == ins["category"]).to_numpy()
    rows = []
    for t in THRESHOLD_GRID:
        answered = confidence >= t
        n = int(answered.sum())
        rows.append({"threshold": float(t), "coverage": round(n / len(ins), 4),
                     "answered": n, "accuracy_on_answered": round(float(correct[answered].mean()), 4) if n else None})
    return rows


def run_select() -> dict:
    import benchmark_evaluation as be

    for path in (SELECTION_MD, SELECTION_JSON):
        if path.exists():
            raise SystemExit(f"refusing to overwrite {path}")
    guard = json.loads(GUARD_JSON.read_text(encoding="utf-8"))
    models, items = {}, {}
    for name in ("current",) + VARIANTS:
        json_path, items_path = _dev_paths(name)
        if json_path.exists():
            models[name] = json.loads(json_path.read_text(encoding="utf-8"))
            items[name] = pd.read_csv(items_path, dtype={"id": str})
    if "current" not in models:
        raise SystemExit("refusing: the deployed model's development report is missing")
    for v in guard["passing"]:
        if v not in models:
            raise SystemExit(f"refusing: {v} passed the guard but has no development report")

    def m(name):
        return models[name]["measures"]

    v0_f1 = m("current")["overall"]["f1_macro"]
    scored = [v for v in VARIANTS if v in models]
    ranked = sorted(scored, key=lambda v: -m(v)["overall"]["f1_macro"])
    if len(ranked) > 1 and m(ranked[0])["overall"]["f1_macro"] == m(ranked[1])["overall"]["f1_macro"]:
        raise SystemExit(f"refusing: exact tie on development macro-F1 between {ranked[0]} and {ranked[1]}")
    best = ranked[0] if ranked else None
    margin = (m(best)["overall"]["f1_macro"] - v0_f1) if best else None
    chosen = best if best and margin >= SELECTION_MARGIN - 1e-9 else None

    # Paired comparisons with the deployed model on the development half (informational).
    in_scope_ids = items["current"].loc[items["current"]["category"] != "none", "id"]
    paired = {}
    base = items["current"].set_index("id").loc[in_scope_ids]
    right_0 = (base["predicted_category"] == base["category"]).to_numpy()
    for v in scored:
        other = items[v].set_index("id").loc[in_scope_ids]
        right_v = (other["predicted_category"] == other["category"]).to_numpy()
        b, c = int((right_0 & ~right_v).sum()), int((~right_0 & right_v).sum())
        lo, hi = be.paired_bootstrap_difference(right_0, right_v)
        paired[v] = {"accuracy_difference": float(right_v.mean() - right_0.mean()),
                     "bootstrap95": [lo, hi], "deployed_right_candidate_wrong": b,
                     "candidate_right_deployed_wrong": c, "mcnemar_exact_p": be.mcnemar_exact(b, c)}

    curves = {name: threshold_curve(items[name]) for name in models}
    payload = {"created_at_utc": _now(), "rule": "highest development macro-F1 among the refitted "
               f"candidates; it must beat the deployed model's by at least {SELECTION_MARGIN}",
               "deployed_f1_macro": v0_f1, "ranking": ranked, "best": best,
               "best_margin": margin, "chosen": chosen,
               "not_refitted": [v for v in VARIANTS if v not in guard["passing"]],
               "dev": {name: {"overall": m(name)["overall"], "at_threshold": m(name)["at_threshold"],
                              "out_of_scope": m(name)["out_of_scope"],
                              "vocabulary": {k: m(name)["vocabulary"][k] for k in
                                             ("mean_oov_share_in_scope", "items_with_no_active_feature")},
                              "artifact_sha256": models[name]["model"]["artifact_sha256"]}
                       for name in models},
               "paired_with_deployed": paired, "threshold_curves_exploratory": curves}

    pct, ci = be.pct, be.ci
    label = {"current": "V0 (deployed)"} | {v: v for v in VARIANTS}
    md = ["# Candidate selection on the development half (benchmark v1)", "",
          f"Written {payload['created_at_utc']} by `src/candidate_model.py select`, from the development-half "
          "reports of `src/benchmark_evaluation.py` (deployed model: `benchmark_v1_current__dev`, Phase 1B; "
          "candidates: `benchmark_v1_<V>__dev`). Evaluation only: nothing is deployed. Public NYC 311 "
          "service-request scope, not university data.", "",
          "## Rule (U9 step 3, fixed before scoring)", "",
          "- Among the refitted candidates, choose the one with the highest development macro-F1.",
          f"- It must beat the deployed model's development macro-F1 ({v0_f1:.4f}) by at least "
          f"{SELECTION_MARGIN}. Otherwise: no candidate, and the sealed half is not scored.", "",
          "## Development results (158 items: 149 in scope, 9 out of scope)", ""]
    md += ["| Model | Guard macro-F1 (split B) | Accuracy | Macro-F1 [bootstrap 95%] | Δ macro-F1 vs V0 | "
           "Routed at 0.65 | Right among routed | Routed and wrong | Out of scope referred | "
           "Mean OOV share | No active word feature |",
           "|---|---|---|---|---|---|---|---|---|---|---|"]
    for name in ("current",) + VARIANTS:
        if name not in models:
            g = guard["variants"][name]
            md.append(f"| {label[name]} | {g['f1_macro']:.4f} (fails) | not refitted | | | | | | | | |")
            continue
        o, t, oos, voc = m(name)["overall"], m(name)["at_threshold"], m(name)["out_of_scope"], m(name)["vocabulary"]
        gf1 = f"{SPLIT_B_F1:.4f} (record)" if name == "current" else f"{guard['variants'][name]['f1_macro']:.4f}"
        delta = "–" if name == "current" else f"{o['f1_macro'] - v0_f1:+.4f}"
        md.append(f"| {label[name]} | {gf1} | {pct(o['accuracy'])} ({o['correct']}/{o['n']}) {ci(o['accuracy_wilson95'])} | "
                  f"{o['f1_macro']:.4f} [{o['f1_macro_bootstrap95'][0]:.3f}–{o['f1_macro_bootstrap95'][1]:.3f}] | "
                  f"{delta} | {t['routed']}/{t['n']} = {pct(t['routed_share'])} | "
                  f"{t['routed_correct']}/{t['routed']} = {pct(t['routed_accuracy'])} {ci(t['routed_accuracy_wilson95'])} | "
                  f"{t['routed_wrong']} | {oos['referred']}/{oos['n']} | {pct(voc['mean_oov_share_in_scope'])} | "
                  f"{voc['items_with_no_active_feature']} |")
    md += ["", "Accuracy intervals are Wilson 95%; macro-F1 intervals are a bootstrap over items "
           "(2,000 resamples, seed 42). Accuracy counts the top category whether or not the item was "
           "referred, as split B did. The OOV share and the no-active-feature count use each model's own "
           "word vectorizer; character n-grams are not counted.", "",
           "## Per-category recall on the development half", ""]
    names = [n for n in ("current",) + VARIANTS if n in models]
    md += ["| Category | " + " | ".join(label[n] for n in names) + " |", "|---|" + "---|" * len(names)]
    cats = [c["category"] for c in m("current")["per_category"]]
    for i, cat in enumerate(cats):
        cells = []
        for n in names:
            c = m(n)["per_category"][i]
            cells.append(f"{c['correct']}/{c['items']}")
        md.append(f"| {cat} | " + " | ".join(cells) + " |")
    md += ["", "## Paired with the deployed model (in-scope items; informational, not the rule)", "",
           "| Candidate | Accuracy difference | Paired bootstrap 95% | Deployed right, candidate wrong | "
           "Candidate right, deployed wrong | Exact McNemar p |", "|---|---|---|---|---|---|"]
    for v in scored:
        p = paired[v]
        md.append(f"| {v} | {100 * p['accuracy_difference']:+.1f} points | "
                  f"[{100 * p['bootstrap95'][0]:+.1f}, {100 * p['bootstrap95'][1]:+.1f}] | "
                  f"{p['deployed_right_candidate_wrong']} | {p['candidate_right_deployed_wrong']} | "
                  f"{p['mcnemar_exact_p']:.4f} |")
    md += ["", "## Decision", ""]
    if chosen:
        md += [f"**Chosen: {chosen}.** It has the highest development macro-F1 "
               f"({m(chosen)['overall']['f1_macro']:.4f}), {margin:+.4f} above the deployed model's "
               f"{v0_f1:.4f}, which meets the required {SELECTION_MARGIN}. "
               f"Ranking by development macro-F1: {', '.join(f'{v} {m(v)['overall']['f1_macro']:.4f}' for v in ranked)}.",
               "",
               f"Next (U11): one scoring of the sealed half with `python src/benchmark_evaluation.py --half sealed "
               f"--final --candidate models/candidates/{chosen}`."]
    else:
        md += ["**No candidate.** " + (
            f"The best candidate, {best}, has development macro-F1 {m(best)['overall']['f1_macro']:.4f}, "
            f"{margin:+.4f} against the deployed model's {v0_f1:.4f}; the rule requires at least "
            f"+{SELECTION_MARGIN}." if best else "No candidate passed the guard.")
            + " The sealed half is not scored."]
    md += ["", "## Caveats", "",
           "- The development half informed the hand-written resident vocabulary used by V2 and V3 "
           "(`src/resident_vocabulary.py` lists the 149 ids), so their development scores are optimistic. "
           "V1 used no development information. The sealed half, which no one has read, is the fair test.",
           "- 149 in-scope items: differences of a few points are within noise, and per-category figures "
           "rest on 14–15 items each.",
           "- The text is synthetic resident-style wording, not real complaints.", "",
           "## Threshold curve on the development half (exploratory)", "",
           "Exploratory only, on the 0.00–0.95 grid of `finalize_model.tune_threshold`, in-scope items. "
           "No threshold is chosen or changed; every model is measured at 0.65.", ""]
    md += ["| Threshold | " + " | ".join(f"{label[n]} coverage / accuracy" for n in names) + " |",
           "|---|" + "---|" * len(names)]
    for i, t in enumerate(THRESHOLD_GRID):
        cells = []
        for n in names:
            row = curves[n][i]
            cells.append(f"{pct(row['coverage'])} / {pct(row['accuracy_on_answered'])}")
        md.append(f"| {t:.2f} | " + " | ".join(cells) + " |")
    _write_new(SELECTION_JSON, json.dumps(_plain(payload), indent=2) + "\n")
    _write_new(SELECTION_MD, "\n".join(md) + "\n")
    print(f"wrote {SELECTION_MD.name} and {SELECTION_JSON.name}; chosen: {chosen or 'no candidate'}")
    return payload


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------
def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    p_guard = sub.add_parser("guard", help="U9 step 1 on split B")
    which = p_guard.add_mutually_exclusive_group(required=True)
    which.add_argument("--variant", choices=VARIANTS)
    which.add_argument("--report", action="store_true")
    p_refit = sub.add_parser("refit", help="U9 step 2: calibrated fit on all rows")
    p_refit.add_argument("--variant", choices=VARIANTS, required=True)
    sub.add_parser("select", help="U9 step 3: choose on the development half")
    args = parser.parse_args(argv)

    problems = resident_vocabulary.check()
    if problems:
        raise SystemExit("refusing: the resident vocabulary breaks its rules: " + "; ".join(problems))
    try:
        if args.command == "guard":
            if args.report:
                write_guard_report()
            else:
                run_guard_variant(args.variant)
        elif args.command == "refit":
            run_refit(args.variant)
        else:
            run_select()
    except SystemExit as exc:
        if isinstance(exc.code, str):
            print(exc.code, file=sys.stderr)
            return 2
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
