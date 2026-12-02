"""Score a model on the resident-style benchmark v1. EVALUATION ONLY.

Nothing here trains, changes or replaces a model, the 0.65 threshold, the
categories, the routing table or the prepared data. The benchmark is
synthetic resident-style text (data/benchmark/README.md); it is public NYC 311
service-request scope, NOT university data.

Modes
-----
    python src/benchmark_evaluation.py
        The deployed model (models/primary) on the development half.
    python src/benchmark_evaluation.py --model models/candidates/V1
        A candidate on the development half. Its threshold and confidence type
        are read from the metadata beside it (candidate_metadata.json, else
        model_metadata.json); it never borrows the deployed model's.
    python src/benchmark_evaluation.py --half sealed --final --candidate models/candidates/V1
        The one final comparison: the deployed model and the candidate on the
        sealed half, together. It refuses if the manifest records
        sealed_scored_at_utc, and writes that field only after its outputs
        are written. The sealed half is refused in every other form.

Before reading a half, its SHA-256 is checked against
data/benchmark/v1/benchmark_manifest.json; a mismatch is refused. Only the half
being scored is read (the dev mode never touches the sealed file).

Scoring goes through predict.ComplaintRouter, the class the ML service uses,
so preprocessing and the threshold are exactly the application's.

Measures (approved decision U6)
-------------------------------
    * accuracy and macro-F1 over the in-scope items, from
      evaluate_models.compute_metrics. They count the top category whether or
      not the item was referred, as split B did. Accuracy has a Wilson 95%
      interval; both have a bootstrap 95% interval over items (2,000
      resamples, seed 42);
    * per-category precision and recall with Wilson 95% intervals;
    * at the model's threshold: the share routed, the accuracy of the routed
      items (Wilson interval), the count routed and wrong, the count referred
      but right;
    * a reliability table: confidence bands 0-0.50, 0.50-0.65, 0.65-0.80,
      0.80-0.90 and 0.90-1.00, each with its count, mean confidence and
      observed accuracy;
    * out-of-scope items: the share referred, and where the rest were routed;
    * the top confusion pairs (evaluate_models.top_confusions);
    * vocabulary coverage: the share of each item's words, after the word
      vectorizer's own analyzer, that are out of vocabulary, and the items
      with no active word feature.
    The final comparison adds the accuracy difference with a paired bootstrap
    95% interval over items (2,000 resamples, seed 42) and an exact two-sided
    McNemar test on the discordant items.

    In the items file, "correct" means the right top category for an
    in-scope item, and "referred to manual review" for an out-of-scope item.

Outputs (never overwritten)
---------------------------
    reports/metrics/benchmark_v1_<model>__<half>.md / .json / __items.csv
        <model> is "current" for the deployed model, else the candidate
        directory's name (V1, V2, V3)
    reports/metrics/benchmark_v1_final__sealed.md / .json / __items.csv
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn

import benchmark
import config
import evaluate_models
import predict

Z95 = 1.959963984540054
N_RESAMPLES = 2_000
BANDS = ((0.00, 0.50), (0.50, 0.65), (0.65, 0.80), (0.80, 0.90), (0.90, 1.00))
NONE = benchmark.NONE_LABEL
CURRENT = "current"
FINAL = "final"

ITEM_COLUMNS = ["id", "category", "predicted_category", "confidence",
                "needs_manual_review", "correct", "oov_words",
                "style", "oov_share", "no_active_feature"]

# Split B (descriptor-disjoint) figures, for an indicative comparison only.
SPLIT_B = {
    "accuracy": 0.7232,          # model_comparison.csv: descriptor_disjoint, linear_svm
    "routed_share": 0.8707,      # confidence_threshold_curve.csv: threshold 0.65, coverage
    "routed_accuracy": 0.8072,   # the same row: accuracy_on_answered
}
SPLIT_B_NOTE = (
    "Split B scores held-out NYC 311 picklist text (descriptor + descriptor_2 + "
    "location_type) whose descriptors were never seen in training; this benchmark "
    "scores hand-written resident sentences. The text, the size (59,016 rows in 88 "
    "descriptor groups versus about 150 items) and the label source differ, so the "
    "comparison is only indicative. The split-B accuracy is the uncalibrated Linear "
    "SVM's (model_comparison.csv); the routing figures are the calibrated split-B "
    "model's at 0.65 (confidence_threshold_curve.csv)."
)


# --------------------------------------------------------------------------
# Statistics
# --------------------------------------------------------------------------
def wilson(k: int, n: int, z: float = Z95) -> tuple[float | None, float | None]:
    """Wilson score interval for k successes in n trials."""
    if n == 0:
        return (None, None)
    p = k / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


def bootstrap_metrics(y_true: np.ndarray, y_pred: np.ndarray,
                      n_resamples: int = N_RESAMPLES, seed: int = config.SEED) -> dict:
    """Percentile 95% intervals of accuracy and macro-F1, resampling items."""
    rng = np.random.default_rng(seed)
    size = len(y_true)
    acc, f1 = [], []
    for _ in range(n_resamples):
        idx = rng.integers(0, size, size)
        m = evaluate_models.compute_metrics(y_true[idx], y_pred[idx])
        acc.append(m["accuracy"])
        f1.append(m["f1_macro"])
    return {"accuracy": (float(np.percentile(acc, 2.5)), float(np.percentile(acc, 97.5))),
            "f1_macro": (float(np.percentile(f1, 2.5)), float(np.percentile(f1, 97.5)))}


def paired_bootstrap_difference(correct_a: np.ndarray, correct_b: np.ndarray,
                                n_resamples: int = N_RESAMPLES,
                                seed: int = config.SEED) -> tuple[float, float]:
    """95% percentile interval of accuracy(b) - accuracy(a), same items resampled."""
    a = np.asarray(correct_a, dtype=float)
    b = np.asarray(correct_b, dtype=float)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(a), size=(n_resamples, len(a)))
    diffs = b[idx].mean(axis=1) - a[idx].mean(axis=1)
    return (float(np.percentile(diffs, 2.5)), float(np.percentile(diffs, 97.5)))


def mcnemar_exact(b: int, c: int) -> float:
    """Exact two-sided McNemar p-value from the two discordant counts."""
    n = b + c
    if n == 0:
        return 1.0
    tail = sum(math.comb(n, i) for i in range(min(b, c) + 1)) / 2 ** n
    return min(1.0, 2 * tail)


# --------------------------------------------------------------------------
# Inputs
# --------------------------------------------------------------------------
def load_manifest(benchmark_dir: Path) -> dict:
    path = benchmark_dir / benchmark.MANIFEST_NAME
    if not path.exists():
        raise SystemExit(f"refusing: {path} does not exist; lock the benchmark first")
    return json.loads(path.read_text(encoding="utf-8"))


def read_half(benchmark_dir: Path, manifest: dict, half: str) -> pd.DataFrame:
    """Read one half after checking its SHA-256 against the manifest."""
    name = benchmark.HALF_FILES[half]
    data = (benchmark_dir / name).read_bytes()
    actual = hashlib.sha256(data).hexdigest()
    expected = manifest["sha256"].get(name)
    if actual != expected:
        raise SystemExit(f"refusing: {name} sha256 {actual} does not match the "
                         f"manifest's {expected}")
    frame = pd.read_csv(io.BytesIO(data), dtype=str, keep_default_na=False)
    if list(frame.columns) != benchmark.LOCKED_COLUMNS or len(frame) != manifest["items"][half]:
        raise SystemExit(f"refusing: {name} does not have the manifest's shape")
    return frame


def load_router(model_dir: Path | None) -> tuple[predict.ComplaintRouter, str]:
    """The deployed router, or a candidate with the metadata beside it."""
    if model_dir is None:
        return predict.ComplaintRouter(), CURRENT
    name = model_dir.name
    if not re.fullmatch(r"[A-Za-z0-9_-]+", name) or name in (CURRENT, FINAL):
        raise SystemExit(f"refusing: unusable model directory name {name!r}")
    for candidate in ("candidate_metadata.json", "model_metadata.json"):
        metadata = model_dir / candidate
        if metadata.exists():
            break
    else:
        raise SystemExit(f"refusing: no metadata beside {model_dir}; a candidate must "
                         f"not borrow the deployed model's threshold")
    router = predict.ComplaintRouter(model_path=model_dir / "complaint_pipeline.joblib",
                                     metadata_path=metadata)
    return router, name


def word_vectorizer(pipeline):
    """The word TF-IDF step: "tfidf", or "tfidf" inside a "features" union."""
    steps = getattr(pipeline, "named_steps", {})
    if "tfidf" in steps:
        return steps["tfidf"]
    if "features" in steps:
        return dict(steps["features"].transformer_list)["tfidf"]
    raise ValueError("the pipeline has no word vectorizer named 'tfidf'")


def vocabulary_check(vectorizer, normalized: str) -> tuple[list[str], float | None, bool]:
    """(out-of-vocabulary words, their share of the words, any active feature)."""
    tokens = vectorizer.build_analyzer()(normalized)
    vocabulary = vectorizer.vocabulary_
    words = [t for t in tokens if " " not in t]
    oov = [w for w in words if w not in vocabulary]
    share = len(oov) / len(words) if words else None
    active = any(t in vocabulary for t in tokens)
    return sorted(set(oov)), share, active


# --------------------------------------------------------------------------
# Scoring
# --------------------------------------------------------------------------
def score_items(router: predict.ComplaintRouter, frame: pd.DataFrame) -> pd.DataFrame:
    vectorizer = word_vectorizer(router.pipeline)
    rows = []
    for item in frame.itertuples(index=False):
        result = router.predict(item.text)
        oov, share, active = vocabulary_check(vectorizer, result["normalized_text"])
        referred = bool(result["needs_manual_review"])
        predicted = result["predicted_category"]
        correct = (predicted == item.category) if item.category != NONE else referred
        rows.append({
            "id": item.id, "category": item.category, "predicted_category": predicted,
            "confidence": None if result["confidence"] is None else round(float(result["confidence"]), 6),
            "needs_manual_review": referred, "correct": bool(correct),
            "oov_words": " ".join(oov), "style": item.style,
            "oov_share": None if share is None else round(share, 6),
            "no_active_feature": not active,
        })
    return pd.DataFrame(rows, columns=ITEM_COLUMNS)


def _band_mask(confidence: pd.Series, low: float, high: float) -> pd.Series:
    upper = confidence <= high if high >= 1.0 else confidence < high
    return (confidence >= low) & upper


def measures(items: pd.DataFrame, threshold: float, categories: list[str],
             n_resamples: int = N_RESAMPLES) -> dict:
    """Every U6 measure for one model's scored items."""
    ins = items.loc[items["category"] != NONE].reset_index(drop=True)
    oos = items.loc[items["category"] == NONE].reset_index(drop=True)
    y_true = ins["category"].to_numpy(dtype=object)
    y_pred = ins["predicted_category"].fillna("(no prediction)").to_numpy(dtype=object)
    hit = y_true == y_pred
    n, k = len(ins), int(hit.sum())

    metrics = evaluate_models.compute_metrics(y_true, y_pred)
    boot = bootstrap_metrics(y_true, y_pred, n_resamples)
    overall = {"n": n, "correct": k, "accuracy": metrics["accuracy"],
               "accuracy_wilson95": wilson(k, n), "accuracy_bootstrap95": boot["accuracy"],
               "f1_macro": metrics["f1_macro"], "f1_macro_bootstrap95": boot["f1_macro"],
               "precision_macro": metrics["precision_macro"], "recall_macro": metrics["recall_macro"]}

    per_category = []
    for category in categories:
        tp = int(((y_true == category) & hit).sum())
        n_true = int((y_true == category).sum())
        n_pred = int((y_pred == category).sum())
        per_category.append({
            "category": category, "items": n_true, "predicted": n_pred, "correct": tp,
            "recall": tp / n_true if n_true else None, "recall_wilson95": wilson(tp, n_true),
            "precision": tp / n_pred if n_pred else None, "precision_wilson95": wilson(tp, n_pred),
        })

    referred = ins["needs_manual_review"].astype(bool).to_numpy()
    routed = ~referred
    r, rc = int(routed.sum()), int((routed & hit).sum())
    at_threshold = {
        "threshold": threshold, "n": n, "routed": r, "routed_share": r / n if n else None,
        "routed_share_wilson95": wilson(r, n), "routed_correct": rc,
        "routed_accuracy": rc / r if r else None, "routed_accuracy_wilson95": wilson(rc, r),
        "routed_wrong": r - rc, "referred": n - r,
        "referred_right": int((referred & hit).sum()), "referred_wrong": int((referred & ~hit).sum()),
    }

    confidence = pd.to_numeric(ins["confidence"], errors="coerce")
    reliability = []
    for low, high in BANDS:
        mask = _band_mask(confidence, low, high).to_numpy()
        count, correct = int(mask.sum()), int((mask & hit).sum())
        reliability.append({
            "band": f"{low:.2f}-{high:.2f}", "items": count,
            "mean_confidence": float(confidence[mask].mean()) if count else None,
            "accuracy": correct / count if count else None, "correct": correct,
            "accuracy_wilson95": wilson(correct, count),
        })

    oos_referred = int(oos["needs_manual_review"].astype(bool).sum())
    routed_to = Counter(oos.loc[~oos["needs_manual_review"].astype(bool), "predicted_category"])
    out_of_scope = {
        "n": len(oos), "referred": oos_referred,
        "referred_share": oos_referred / len(oos) if len(oos) else None,
        "referred_share_wilson95": wilson(oos_referred, len(oos)),
        "routed_to": dict(sorted(routed_to.items(), key=lambda kv: (-kv[1], kv[0]))),
        "top_category_counts": dict(Counter(oos["predicted_category"].fillna("(no prediction)")).most_common()),
    }

    confusions = evaluate_models.top_confusions(y_true, y_pred, categories, limit=10)

    by_style = []
    for style in benchmark.STYLES:
        mask = (ins["style"] == style).to_numpy()
        count, correct = int(mask.sum()), int((mask & hit).sum())
        by_style.append({"style": style, "items": count, "correct": correct,
                         "accuracy": correct / count if count else None,
                         "accuracy_wilson95": wilson(correct, count)})

    word_counter = Counter(w for words in items["oov_words"] for w in str(words).split())
    vocabulary = {
        "mean_oov_share_in_scope": float(pd.to_numeric(ins["oov_share"], errors="coerce").mean()),
        "mean_oov_share_out_of_scope": (float(pd.to_numeric(oos["oov_share"], errors="coerce").mean())
                                        if len(oos) else None),
        "items_with_no_active_feature": int(items["no_active_feature"].astype(bool).sum()),
        "ids_with_no_active_feature": items.loc[items["no_active_feature"].astype(bool), "id"].tolist(),
        "items_with_any_oov_word": int((items["oov_words"].astype(str).str.len() > 0).sum()),
        "most_common_oov_words": word_counter.most_common(25),
    }

    return {"overall": overall, "per_category": per_category, "at_threshold": at_threshold,
            "reliability": reliability, "out_of_scope": out_of_scope,
            "top_confusions": confusions.to_dict("records"), "by_style": by_style,
            "vocabulary": vocabulary}


# --------------------------------------------------------------------------
# Writing
# --------------------------------------------------------------------------
def _json_ready(value):
    if isinstance(value, dict):
        return {str(k): _json_ready(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_ready(v) for v in value]
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        return None if math.isnan(float(value)) else round(float(value), 6)
    if isinstance(value, np.bool_):
        return bool(value)
    return value


def pct(x) -> str:
    return "–" if x is None else f"{100 * x:.1f}%"


def ci(interval) -> str:
    lo, hi = interval
    return "–" if lo is None else f"[{100 * lo:.1f}–{100 * hi:.1f}]"


def md_table(header: list[str], rows: list[list]) -> list[str]:
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(str(c) for c in row) + " |" for row in rows]
    return lines


def plain_summary(m: dict) -> list[str]:
    o, t, oos, v = m["overall"], m["at_threshold"], m["out_of_scope"], m["vocabulary"]
    weakest = sorted((c for c in m["per_category"] if c["recall"] is not None),
                     key=lambda c: (c["recall"], c["category"]))[:3]
    confusions = m["top_confusions"]
    weak_lines = []
    for c in weakest:
        goes = [f"{x['predicted']} ({x['count']})" for x in confusions if x["actual"] == c["category"]][:2]
        weak_lines.append(f"{c['category']} {c['correct']}/{c['items']}"
                          + (f", mostly to {' and '.join(goes)}" if goes else ""))
    high = next(b for b in m["reliability"] if b["band"] == "0.90-1.00")
    low = [b for b in m["reliability"] if b["band"] in ("0.00-0.50", "0.50-0.65")]
    low_n = sum(b["items"] for b in low)
    low_k = sum(b["correct"] for b in low)
    routed_to = ", ".join(f"{k} {v}" for k, v in oos["routed_to"].items()) or "none"
    return [
        f"- **Right category:** {o['correct']} of {o['n']} in-scope complaints, "
        f"{pct(o['accuracy'])} (95% interval {ci(o['accuracy_wilson95'])}). "
        f"Macro-F1 {o['f1_macro']:.3f} (bootstrap 95% interval "
        f"{o['f1_macro_bootstrap95'][0]:.3f}–{o['f1_macro_bootstrap95'][1]:.3f}).",
        f"- **At the {t['threshold']:.2f} threshold:** {t['routed']} of {t['n']} would be routed "
        f"automatically ({pct(t['routed_share'])}); {t['routed_correct']} of those are right, "
        f"{pct(t['routed_accuracy'])} {ci(t['routed_accuracy_wilson95'])}. So {t['routed_wrong']} "
        f"complaints would go to the wrong office without review, and {t['referred']} would go to "
        f"manual review ({t['referred_right']} of them with the right top category).",
        f"- **Weakest categories (recall):** {'; '.join(weak_lines)}.",
        f"- **Confidence:** at 0.90 or above, {high['correct']} of {high['items']} are right "
        f"({pct(high['accuracy'])} {ci(high['accuracy_wilson95'])}); below 0.65, "
        f"{low_k} of {low_n} ({pct(low_k / low_n if low_n else None)} "
        f"{ci(wilson(low_k, low_n))}).",
        f"- **Out of scope:** {oos['referred']} of {oos['n']} referred "
        f"({pct(oos['referred_share'])} {ci(oos['referred_share_wilson95'])}); routed: {routed_to}.",
        f"- **Vocabulary:** on average {pct(v['mean_oov_share_in_scope'])} of an in-scope item's words "
        f"are unknown to the model; {v['items_with_no_active_feature']} items have no known word "
        f"or word pair at all.",
    ]


def model_sections(m: dict, heading: str = "##") -> list[str]:
    o, t, oos, v = m["overall"], m["at_threshold"], m["out_of_scope"], m["vocabulary"]
    h = heading
    lines = [f"{h} Overall (in-scope items)", ""]
    lines += md_table(["Measure", "Value", "95% interval"], [
        ["Accuracy (top category)", f"{pct(o['accuracy'])} ({o['correct']}/{o['n']})",
         f"Wilson {ci(o['accuracy_wilson95'])}; bootstrap {ci(o['accuracy_bootstrap95'])}"],
        ["Macro-F1", f"{o['f1_macro']:.4f}",
         f"bootstrap {o['f1_macro_bootstrap95'][0]:.4f}–{o['f1_macro_bootstrap95'][1]:.4f}"],
        ["Macro precision / recall", f"{o['precision_macro']:.4f} / {o['recall_macro']:.4f}", ""],
    ])
    lines += ["", "A complaint counts as right when its top category is right, whether or not "
              "it was referred, as split B did.", "",
              f"{h} At the threshold ({t['threshold']:.2f})", ""]
    lines += md_table(["Measure", "Value", "95% interval"], [
        ["Routed automatically", f"{t['routed']}/{t['n']} = {pct(t['routed_share'])}",
         ci(t["routed_share_wilson95"])],
        ["Right among routed", f"{t['routed_correct']}/{t['routed']} = {pct(t['routed_accuracy'])}",
         ci(t["routed_accuracy_wilson95"])],
        ["Routed and wrong", t["routed_wrong"], ""],
        ["Referred", t["referred"], ""],
        ["Referred but right (top category)", t["referred_right"], ""],
        ["Referred and wrong", t["referred_wrong"], ""],
    ])
    lines += ["", f"{h} Reliability (in-scope items)", ""]
    lines += md_table(["Confidence band", "Items", "Mean confidence", "Observed accuracy", "95% interval"],
                      [[b["band"], b["items"],
                        "–" if b["mean_confidence"] is None else f"{b['mean_confidence']:.3f}",
                        f"{pct(b['accuracy'])} ({b['correct']}/{b['items']})" if b["items"] else "–",
                        ci(b["accuracy_wilson95"])] for b in m["reliability"]])
    lines += ["", f"{h} Per category (in-scope items)", ""]
    lines += md_table(["Category", "Items", "Recall", "95%", "Predicted", "Precision", "95%"],
                      [[c["category"], c["items"], f"{pct(c['recall'])} ({c['correct']}/{c['items']})",
                        ci(c["recall_wilson95"]), c["predicted"],
                        f"{pct(c['precision'])} ({c['correct']}/{c['predicted']})" if c["predicted"] else "–",
                        ci(c["precision_wilson95"])] for c in m["per_category"]])
    lines += ["", f"{h} Most frequent confusions", ""]
    lines += md_table(["Actual", "Predicted", "Items", "% of actual"],
                      [[x["actual"], x["predicted"], x["count"], f"{x['pct_of_actual_class']}%"]
                       for x in m["top_confusions"]]) if m["top_confusions"] else ["None."]
    lines += ["", f"{h} Out-of-scope items (label none)", "",
              f"{oos['referred']} of {oos['n']} referred to manual review "
              f"({pct(oos['referred_share'])} {ci(oos['referred_share_wilson95'])}). "
              f"Routed to: {', '.join(f'{k} ({c})' for k, c in oos['routed_to'].items()) or 'nothing'}.",
              "", f"{h} By style (in-scope items)", ""]
    lines += md_table(["Style", "Items", "Accuracy", "95% interval"],
                      [[s["style"], s["items"], f"{pct(s['accuracy'])} ({s['correct']}/{s['items']})",
                        ci(s["accuracy_wilson95"])] for s in m["by_style"]])
    lines += ["", f"{h} Vocabulary coverage (word vectorizer)", "",
              f"- Mean share of an item's words that are out of vocabulary: "
              f"{pct(v['mean_oov_share_in_scope'])} in scope, "
              f"{pct(v['mean_oov_share_out_of_scope'])} out of scope.",
              f"- Items with at least one out-of-vocabulary word: {v['items_with_any_oov_word']}.",
              f"- Items with no active word feature: {v['items_with_no_active_feature']}"
              + (f" ({', '.join(v['ids_with_no_active_feature'])})" if v["ids_with_no_active_feature"] else "")
              + ".",
              "- Most frequent out-of-vocabulary words (items containing them): "
              + (", ".join(f"{w} ({c})" for w, c in v["most_common_oov_words"]) or "none") + "."]
    return lines


def model_record(router: predict.ComplaintRouter, name: str) -> dict:
    path = router.model_path
    return {"name": name, "artifact": path.relative_to(config.PROJECT_ROOT).as_posix()
            if path.is_relative_to(config.PROJECT_ROOT) else path.as_posix(),
            "artifact_sha256": hashlib.sha256(router.model_path.read_bytes()).hexdigest(),
            "threshold": router.threshold, "confidence_type": router.confidence_type,
            "categories": list(router.categories)}


def benchmark_lines(manifest: dict, half: str) -> list[str]:
    review = manifest["review"]
    return [
        f"- Benchmark {manifest['version']}, {half} half: {manifest['items'][half]} items "
        f"(sha256 `{manifest['sha256'][benchmark.HALF_FILES[half]]}`), locked "
        f"{manifest['created_at_utc']}; {manifest['items']['total']} items in all.",
        "- Synthetic resident-style text, not real complaints. " + manifest["drafting"],
        f"- Owner review: {review['method']} The owner deleted "
        f"{manifest['owner_deleted_cells']} cells ({', '.join(manifest['owner_deleted_ids'])}) and "
        f"relabelled {manifest['owner_relabelled']}; owner_check was filled by "
        f"{review['owner_check_filled_by']}. The id lists are in the manifest.",
    ]


def _outputs(out_dir: Path, name: str, half: str) -> dict[str, Path]:
    stem = f"benchmark_v1_{name}__{half}"
    return {"md": out_dir / f"{stem}.md", "json": out_dir / f"{stem}.json",
            "items": out_dir / f"{stem}__items.csv"}


def _refuse_existing(paths: dict[str, Path]) -> None:
    existing = [p.name for p in paths.values() if p.exists()]
    if existing:
        raise SystemExit(f"refusing to overwrite {existing}")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def run_single(router: predict.ComplaintRouter, name: str, half: str = "dev",
               benchmark_dir: Path = benchmark.V1_DIR, out_dir: Path = config.REPORTS_METRICS,
               n_resamples: int = N_RESAMPLES) -> dict:
    if half != "dev":
        raise SystemExit("refusing: the sealed half is scored only with --final --candidate")
    manifest = load_manifest(benchmark_dir)
    paths = _outputs(out_dir, name, half)
    _refuse_existing(paths)
    frame = read_half(benchmark_dir, manifest, half)
    items = score_items(router, frame)
    result = measures(items, router.threshold, list(router.categories), n_resamples)
    payload = {"benchmark": manifest["version"], "half": half, "created_at_utc": _now(),
               "half_sha256": manifest["sha256"][benchmark.HALF_FILES[half]],
               "model": model_record(router, name), "scikit_learn": sklearn.__version__,
               "n_resamples": n_resamples, "seed": config.SEED,
               "measures": result, "split_b_reference": SPLIT_B, "split_b_note": SPLIT_B_NOTE}

    label = "the deployed model" if name == CURRENT else f"candidate {name}"
    md = [f"# Resident-style benchmark v1: {label} on the {half} half", "",
          f"Scored {payload['created_at_utc']} by `src/benchmark_evaluation.py`. Evaluation only: "
          "nothing was trained or changed. Public NYC 311 service-request scope, not university data.",
          "", "## In plain words", ""]
    md += plain_summary(result)
    md += ["", "These sentences are generated from the tables below.", "", "## What was scored", ""]
    md += benchmark_lines(manifest, half)
    md += [f"- Model: `{payload['model']['artifact']}` (sha256 `{payload['model']['artifact_sha256']}`), "
           f"threshold {router.threshold}, confidence type {router.confidence_type}, "
           f"scored through `predict.ComplaintRouter` (scikit-learn {sklearn.__version__}).", ""]
    md += ["## Beside split B (indicative only)", ""]
    o, t = result["overall"], result["at_threshold"]
    md += md_table(["Measure", "Split B (descriptor-disjoint)", "This benchmark", "95% interval"], [
        ["Accuracy (top category)", pct(SPLIT_B["accuracy"]), pct(o["accuracy"]), ci(o["accuracy_wilson95"])],
        ["Routed at 0.65", pct(SPLIT_B["routed_share"]), pct(t["routed_share"]), ci(t["routed_share_wilson95"])],
        ["Right among routed", pct(SPLIT_B["routed_accuracy"]), pct(t["routed_accuracy"]),
         ci(t["routed_accuracy_wilson95"])],
    ])
    md += ["", SPLIT_B_NOTE, ""]
    md += model_sections(result)
    md += ["", "## Caveats", "",
           f"- About {o['n']} in-scope items: overall figures have intervals about ±7–8 points wide, "
           "and per-category figures rest on 14–15 items each, so they are rough.",
           "- The text is synthetic, written by one writer; it shows how the model handles "
           "full-sentence wording, not how it performs on real complaints.",
           "- The confidence bands and the threshold figures describe this model only; "
           "no threshold is changed or proposed here."]

    out_dir.mkdir(parents=True, exist_ok=True)
    items.to_csv(paths["items"], index=False, lineterminator="\n")
    paths["json"].write_text(json.dumps(_json_ready(payload), indent=2) + "\n", encoding="utf-8")
    paths["md"].write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"wrote {paths['md'].name}, {paths['json'].name}, {paths['items'].name}")
    return payload


def run_final(current: predict.ComplaintRouter, candidate: predict.ComplaintRouter,
              candidate_name: str, benchmark_dir: Path = benchmark.V1_DIR,
              out_dir: Path = config.REPORTS_METRICS, n_resamples: int = N_RESAMPLES) -> dict:
    """The one scoring of the sealed half: the deployed model and one candidate."""
    manifest_path = benchmark_dir / benchmark.MANIFEST_NAME
    manifest = load_manifest(benchmark_dir)
    if manifest.get("sealed_scored_at_utc"):
        raise SystemExit(f"refusing: the sealed half was already scored at "
                         f"{manifest['sealed_scored_at_utc']}")
    paths = _outputs(out_dir, FINAL, "sealed")
    _refuse_existing(paths)
    frame = read_half(benchmark_dir, manifest, "sealed")

    items = {CURRENT: score_items(current, frame), candidate_name: score_items(candidate, frame)}
    results = {CURRENT: measures(items[CURRENT], current.threshold, list(current.categories), n_resamples),
               candidate_name: measures(items[candidate_name], candidate.threshold,
                                        list(candidate.categories), n_resamples)}
    in_scope = (frame["category"] != NONE).to_numpy()
    right_0 = items[CURRENT]["correct"].to_numpy(dtype=bool)[in_scope]
    right_c = items[candidate_name]["correct"].to_numpy(dtype=bool)[in_scope]
    b = int((right_0 & ~right_c).sum())
    c = int((~right_0 & right_c).sum())
    comparison = {
        "in_scope_items": int(in_scope.sum()),
        "accuracy_current": float(right_0.mean()), "accuracy_candidate": float(right_c.mean()),
        "accuracy_difference": float(right_c.mean() - right_0.mean()),
        "accuracy_difference_bootstrap95": paired_bootstrap_difference(right_0, right_c, n_resamples),
        "current_right_candidate_wrong": b, "candidate_right_current_wrong": c,
        "mcnemar_exact_p": mcnemar_exact(b, c),
    }
    now = _now()
    payload = {"benchmark": manifest["version"], "half": "sealed", "created_at_utc": now,
               "half_sha256": manifest["sha256"][benchmark.SEALED_NAME],
               "models": {CURRENT: model_record(current, CURRENT),
                          candidate_name: model_record(candidate, candidate_name)},
               "scikit_learn": sklearn.__version__, "n_resamples": n_resamples, "seed": config.SEED,
               "comparison": comparison, "measures": results}

    lo, hi = comparison["accuracy_difference_bootstrap95"]
    md = [f"# Resident-style benchmark v1: final comparison on the sealed half", "",
          f"Scored once, {now}, by `src/benchmark_evaluation.py --half sealed --final`. "
          "Evaluation only: nothing was deployed.", "", "## Comparison (in-scope items)", ""]
    md += md_table(["Measure", "Value"], [
        ["Accuracy, deployed model", f"{pct(comparison['accuracy_current'])}"],
        [f"Accuracy, candidate {candidate_name}", f"{pct(comparison['accuracy_candidate'])}"],
        ["Difference (candidate − deployed)",
         f"{100 * comparison['accuracy_difference']:+.1f} points, paired bootstrap 95% interval "
         f"[{100 * lo:+.1f}, {100 * hi:+.1f}]"],
        ["Deployed right, candidate wrong", b], ["Candidate right, deployed wrong", c],
        ["Exact two-sided McNemar p", f"{comparison['mcnemar_exact_p']:.4f}"],
    ])
    md += ["", "With about 150 sealed items, overall differences smaller than about 7–10 points "
           "cannot be told apart from noise; per-category figures from 14–15 items are rougher "
           "still.", "", "## What was scored", ""]
    md += benchmark_lines(manifest, "sealed")
    for name, router in ((CURRENT, current), (candidate_name, candidate)):
        record = payload["models"][name]
        title = "Deployed model" if name == CURRENT else f"Candidate {name}"
        md += ["", f"## {title}", "",
               f"`{record['artifact']}` (sha256 `{record['artifact_sha256']}`), threshold "
               f"{router.threshold}, confidence type {router.confidence_type}.", ""]
        md += plain_summary(results[name]) + [""]
        md += model_sections(results[name], heading="###")

    merged = items[CURRENT].add_prefix(f"{CURRENT}_").rename(
        columns={f"{CURRENT}_id": "id", f"{CURRENT}_category": "category", f"{CURRENT}_style": "style"})
    other = items[candidate_name].drop(columns=["category", "style"]).add_prefix(f"{candidate_name}_")
    merged = merged.merge(other.rename(columns={f"{candidate_name}_id": "id"}), on="id")

    out_dir.mkdir(parents=True, exist_ok=True)
    merged.to_csv(paths["items"], index=False, lineterminator="\n")
    paths["json"].write_text(json.dumps(_json_ready(payload), indent=2) + "\n", encoding="utf-8")
    paths["md"].write_text("\n".join(md) + "\n", encoding="utf-8")

    # Only after every output is written.
    manifest["sealed_scored_at_utc"] = now
    manifest["sealed_scored_with"] = {name: rec["artifact_sha256"] for name, rec in payload["models"].items()}
    manifest["sealed_outputs_sha256"] = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                                         for p in paths.values()}
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {paths['md'].name}, {paths['json'].name}, {paths['items'].name}; "
          f"recorded sealed_scored_at_utc {now}")
    return payload


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------
def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--half", choices=("dev", "sealed"), default="dev")
    parser.add_argument("--model", type=Path, help="a candidate directory (development half)")
    parser.add_argument("--final", action="store_true", help="the one scoring of the sealed half")
    parser.add_argument("--candidate", type=Path, help="the chosen candidate (with --final)")
    parser.add_argument("--benchmark-dir", type=Path, default=benchmark.V1_DIR)
    parser.add_argument("--out-dir", type=Path, default=config.REPORTS_METRICS)
    args = parser.parse_args(argv)

    try:
        if args.half == "sealed" or args.final:
            if not (args.half == "sealed" and args.final and args.candidate and not args.model):
                raise SystemExit("refusing: the sealed half is scored only with "
                                 "--half sealed --final --candidate <dir>")
            candidate, name = load_router(args.candidate)
            current, _ = load_router(None)
            run_final(current, candidate, name, args.benchmark_dir, args.out_dir)
            return 0
        if args.candidate:
            raise SystemExit("refusing: --candidate is for the final sealed comparison; "
                             "use --model for the development half")
        router, name = load_router(args.model)
        run_single(router, name, "dev", args.benchmark_dir, args.out_dir)
        return 0
    except SystemExit as exc:
        if isinstance(exc.code, str):
            print(exc.code, file=sys.stderr)
            return 2
        raise


if __name__ == "__main__":
    sys.exit(main())
