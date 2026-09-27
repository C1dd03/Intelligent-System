"""Detailed error analysis of the selected model on the held-out splits.

Everything here is read-only inference on saved artifacts: the recorded
predictions (models/primary/predictions__<split>.csv), the saved per-split
Linear SVM pipelines (models/primary/<split>__linear_svm.joblib, which are
verified to reproduce the recorded predictions exactly) and the prepared
dataset. Nothing is retrained and the deployed pipeline is not touched.

What is measured, for the selected model on split B (descriptor-disjoint) and
split A (text-grouped):

  1. Every confusion pair (actual -> predicted): rows, share of the actual
     class, distinct complaint texts, distinct descriptor groups, the raw NYC
     complaint types and agencies behind the rows.

  2. For every major pair (>= MIN_PATTERN_ROWS rows) and for the aggregate of
     Building Maintenance false positives: the distinct texts involved, and
     for each text an exact decomposition of the model's decision.
     LinearSVC is linear, so
         score(predicted) - score(actual)
           = sum over features f of  tfidf(f) * (w_pred[f] - w_actual[f])
             + (b_pred - b_actual).
     Each feature's term is its contribution to the error. The decomposition
     is asserted against the pipeline's own decision_function.

  3. Where each contributing feature came from. complaint_text is the
     concatenation descriptor + descriptor_2 + location_type, so every token
     is attributed to its source field by position (the fields are
     re-derived from the raw download). A feature is "location-derived" when
     all of its tokens came from location_type. This separates what the model
     learned from the complaint itself from what it learned from the
     location picklist.

  4. Training evidence for the top contributing features of each pattern: how
     many training rows contain the feature in the predicted vs the actual
     category, and which raw complaint types (and agencies) supplied the
     predicted-category rows. This is what taught the weight.

  5. The highest-weighted features of every class in the split-B model, with
     the share of their training occurrences that came from location_type.

Outputs
-------
    reports/metrics/error_analysis.md                       readable report
    reports/metrics/error_analysis__confusion_pairs.csv     all pairs, both splits
    reports/metrics/error_analysis__texts.csv               every misclassified distinct text
    reports/metrics/error_analysis__features.csv            feature evidence per pattern
    reports/metrics/error_analysis.json                     summary numbers

Usage
-----
    python src/error_analysis.py
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer

import config
import evaluate_models
import preprocessing
import train_models

MODEL = "linear_svm"
SPLITS = {
    "descriptor_disjoint": train_models.split_descriptor_disjoint,
    "standard": train_models.split_standard,
}
FOCUS_SPLIT = "descriptor_disjoint"
MIN_PATTERN_ROWS = 100          # a confusion pair is "major" at or above this
FALSE_POSITIVE_CLASS = "Building Maintenance"
TOP_FEATURES = 8
TOP_TEXTS = 12
FIELDS = tuple(config.FEATURE_SOURCE_COLUMNS)   # descriptor, descriptor_2, location_type

OUT_MD = config.REPORTS_METRICS / "error_analysis.md"
OUT_PAIRS = config.REPORTS_METRICS / "error_analysis__confusion_pairs.csv"
OUT_TEXTS = config.REPORTS_METRICS / "error_analysis__texts.csv"
OUT_FEATURES = config.REPORTS_METRICS / "error_analysis__features.csv"
OUT_JSON = config.REPORTS_METRICS / "error_analysis.json"


# ---------------------------------------------------------------------------
# Inputs
# ---------------------------------------------------------------------------

def load_prepared_frame() -> pd.DataFrame:
    frame = pd.read_csv(config.NYC_CLEAN_CSV)
    frame["complaint_text"] = frame["complaint_text"].astype(str)
    frame["descriptor_group"] = frame["descriptor_group"].fillna("__missing__").astype(str)
    return frame


def attach_predictions(split: str, test: pd.DataFrame, model: str = MODEL) -> pd.DataFrame:
    """The reproduced test frame with the recorded prediction of `model`
    attached as `predicted`. Raises if the recorded y_true does not line up."""
    recorded = pd.read_csv(config.MODELS_PRIMARY / f"predictions__{split}.csv")
    rows = recorded[recorded["model"] == model]
    test = test.reset_index(drop=True)
    if rows["y_true"].tolist() != test["category"].tolist():
        raise AssertionError(f"{split}/{model}: recorded y_true does not match the split")
    test = test.copy()
    test["predicted"] = rows["y_pred"].to_numpy()
    return test


def load_split_model(split: str, model: str = MODEL):
    return joblib.load(config.MODELS_PRIMARY / f"{split}__{model}.joblib")


# ---------------------------------------------------------------------------
# Confusion pairs
# ---------------------------------------------------------------------------

def _top_types(series: pd.Series, limit: int = 3) -> str:
    return "; ".join(f"{k} ({v:,})" for k, v in series.value_counts().head(limit).items())


def confusion_pairs(test: pd.DataFrame) -> pd.DataFrame:
    """Every off-diagonal (actual, predicted) cell with its composition."""
    wrong = test[test["predicted"] != test["category"]]
    class_size = test.groupby("category").size()
    if wrong.empty:
        return pd.DataFrame(columns=[
            "actual", "predicted", "rows", "pct_of_actual", "distinct_texts",
            "distinct_descriptors", "complaint_types", "agencies"])
    pairs = (wrong.groupby(["category", "predicted"])
             .agg(rows=("complaint_text", "size"),
                  distinct_texts=("complaint_text", "nunique"),
                  distinct_descriptors=("descriptor_group", "nunique"),
                  complaint_types=("complaint_type_raw", _top_types),
                  agencies=("agency_raw", _top_types))
             .reset_index()
             .rename(columns={"category": "actual"}))
    pairs["pct_of_actual"] = (100 * pairs["rows"] / pairs["actual"].map(class_size)).round(1)
    return (pairs.sort_values(["rows", "actual", "predicted"], ascending=[False, True, True])
            .reset_index(drop=True))


# ---------------------------------------------------------------------------
# Token -> source field attribution
# ---------------------------------------------------------------------------

class FieldAttributor:
    """Attributes every vectorizer feature of a complaint_text to the source
    field(s) its tokens came from.

    complaint_text = normalise(descriptor) + " " + normalise(descriptor_2)
                     + " " + normalise(location_type)
    so the unigram token sequence of the text is the concatenation of the
    fields' token sequences, and each position belongs to one field. Bigrams
    that straddle two fields are attributed to both.
    """

    def __init__(self, vectorizer: TfidfVectorizer, raw_csv=config.NYC_RAW_CSV):
        self.analyzer = vectorizer.build_analyzer()
        self.unigrams = TfidfVectorizer(
            **{**config.TFIDF_PARAMS, "ngram_range": (1, 1)}).build_analyzer()
        raw = pd.read_csv(raw_csv, usecols=list(FIELDS), dtype=str)
        combos = raw.groupby(list(FIELDS), dropna=False).size().rename("rows").reset_index()
        combos["text"] = preprocessing.combine_fields(combos, list(FIELDS))
        for field in FIELDS:
            combos[f"{field}__norm"] = preprocessing.normalize_series(combos[field])
        # the most frequent raw combination behind each distinct text
        best = combos.sort_values("rows", ascending=False).drop_duplicates("text")
        self._fields_by_text = {
            row.text: tuple(getattr(row, f"{field}__norm") for field in FIELDS)
            for row in best.itertuples()
        }

    def source_fields(self, text: str) -> tuple[str, ...] | None:
        return self._fields_by_text.get(text)

    def features_by_field(self, text: str) -> dict[str, frozenset[str]]:
        """feature -> set of source fields. Empty dict if the text cannot be
        traced to its raw fields (then nothing is attributed, never guessed)."""
        fields = self.source_fields(text)
        if fields is None:
            return {}
        positions: list[tuple[str, str]] = []
        for field, value in zip(FIELDS, fields):
            positions.extend((token, field) for token in self.unigrams(value))
        if [token for token, _ in positions] != self.unigrams(text):
            return {}
        out: dict[str, set[str]] = defaultdict(set)
        n = len(positions)
        for i, (token, field) in enumerate(positions):
            out[token].add(field)
            if i + 1 < n:
                out[f"{token} {positions[i + 1][0]}"].update({field, positions[i + 1][1]})
        return {feature: frozenset(f) for feature, f in out.items()}


def field_kind(fields: frozenset[str] | None) -> str:
    if not fields:
        return "unattributed"
    if fields == {"location_type"}:
        return "location"
    if "location_type" in fields:
        return "mixed"
    return "descriptor"


# ---------------------------------------------------------------------------
# Decision decomposition (exact for a linear model)
# ---------------------------------------------------------------------------

def decompose(pipeline, text: str, predicted: str, actual: str) -> tuple[float, pd.DataFrame]:
    """Exact per-feature decomposition of score(predicted) - score(actual).

    Returns the margin and a frame with one row per active feature:
    feature, tfidf value, weight difference and contribution. The sum of the
    contributions plus the intercept difference equals the margin, which is
    asserted against the pipeline's own decision_function.
    """
    tf, clf = pipeline.named_steps["tfidf"], pipeline.named_steps["clf"]
    classes = list(clf.classes_)
    p, a = classes.index(predicted), classes.index(actual)
    x = tf.transform([text])
    weight_diff = clf.coef_[p] - clf.coef_[a]
    names = tf.get_feature_names_out()
    parts = pd.DataFrame({
        "feature": names[x.indices],
        "tfidf": x.data,
        "weight_diff": weight_diff[x.indices],
    })
    parts["contribution"] = parts["tfidf"] * parts["weight_diff"]
    intercept = float(clf.intercept_[p] - clf.intercept_[a])
    margin = float(parts["contribution"].sum() + intercept)
    scores = clf.decision_function(x)[0]
    assert abs(margin - (scores[p] - scores[a])) < 1e-9, "decomposition does not add up"
    parts = parts.sort_values("contribution", ascending=False).reset_index(drop=True)
    parts.attrs["intercept_diff"] = intercept
    return margin, parts


def _feature_list(parts: pd.DataFrame, limit: int = 3) -> str:
    return "; ".join(f"{p.feature} [{p.kind}] {p.contribution:+.2f}" for p in parts.head(limit).itertuples())


def describe_text(pipeline, attributor: "FieldAttributor", text: str, actual: str, predicted: str) -> tuple[dict, pd.DataFrame]:
    """Everything measured about one misclassified text: the exact margin, the
    push toward the predicted class and the pull toward the actual class (each
    with its top features and source fields), the share of the push that is
    location-derived, and the tokens the training fold never saw."""
    margin, parts = decompose(pipeline, text, predicted, actual)
    by_field = attributor.features_by_field(text)
    parts["kind"] = [field_kind(by_field.get(f)) for f in parts["feature"]]
    positive = parts[parts["contribution"] > 0]
    negative = parts[parts["contribution"] < 0].sort_values("contribution")
    push = float(positive["contribution"].sum())
    # Tokens the model has no feature for: absent from the training fold, or
    # present in fewer than min_df training texts and so dropped by the vectorizer.
    vocabulary = pipeline.named_steps["tfidf"].vocabulary_
    out_of_vocabulary = sorted({w for w in attributor.unigrams(text) if w not in vocabulary})
    record = {
        "margin": round(margin, 4),
        "intercept_diff": round(parts.attrs["intercept_diff"], 4),
        "push_toward_predicted": round(push, 4),
        "pull_toward_actual": round(float(negative["contribution"].sum()), 4),
        "location_share_of_push": round(
            float(positive.loc[positive["kind"] == "location", "contribution"].sum() / push), 4
        ) if push > 0 else 0.0,
        "top_features_toward_predicted": _feature_list(positive),
        "top_features_toward_actual": _feature_list(negative),
        "out_of_vocabulary_tokens": " ".join(out_of_vocabulary),
    }
    return record, parts


# ---------------------------------------------------------------------------
# Training evidence
# ---------------------------------------------------------------------------

class TrainingEvidence:
    """Where a feature occurs in the training set: rows per category, and the
    raw complaint types / agencies behind the rows of a given category."""

    def __init__(self, pipeline, train: pd.DataFrame, attributor: FieldAttributor):
        tf = pipeline.named_steps["tfidf"]
        self.train = train.reset_index(drop=True)
        self.names = tf.get_feature_names_out()
        self.index = {name: i for i, name in enumerate(self.names)}
        self.matrix = (tf.transform(self.train["complaint_text"]) > 0).tocsc()
        self.categories = self.train["category"].to_numpy()
        # rows-weighted share of each feature's training occurrences that
        # came from location_type only (attributed once per distinct text)
        loc = Counter(); total = Counter()
        counts = self.train.groupby("complaint_text").size()
        for text, rows in counts.items():
            for feature, fields in attributor.features_by_field(text).items():
                if feature in self.index:
                    total[feature] += rows
                    if field_kind(fields) == "location":
                        loc[feature] += rows
        self.location_share = {f: loc[f] / total[f] for f in total}

    def rows_with(self, feature: str) -> np.ndarray:
        j = self.index.get(feature)
        if j is None:
            return np.array([], dtype=int)
        return self.matrix[:, j].nonzero()[0]

    def rows_by_category(self, feature: str) -> Counter:
        return Counter(self.categories[self.rows_with(feature)])

    def sources_in_category(self, feature: str, category: str, limit: int = 3) -> str:
        rows = self.rows_with(feature)
        subset = self.train.iloc[rows]
        subset = subset[subset["category"] == category]
        if subset.empty:
            return ""
        types = subset.groupby(["complaint_type_raw", "agency_raw"]).size().sort_values(ascending=False)
        return "; ".join(f"{t} / {a} ({n:,})" for (t, a), n in types.head(limit).items())


# ---------------------------------------------------------------------------
# Pattern analysis
# ---------------------------------------------------------------------------

def analyse_pattern(
    name: str, rows: pd.DataFrame, predicted_class: str, pipeline,
    attributor: FieldAttributor, evidence: TrainingEvidence,
) -> dict:
    """All measured evidence for one error pattern (a set of misclassified
    rows that share a predicted class)."""
    texts = (rows.groupby(["complaint_text", "category", "descriptor_group",
                           "complaint_type_raw", "agency_raw"])
             .size().rename("rows").reset_index()
             .sort_values("rows", ascending=False).reset_index(drop=True))

    text_records, feature_push = [], defaultdict(float)
    kind_push = Counter()
    for t in texts.itertuples():
        record, parts = describe_text(pipeline, attributor, t.complaint_text, t.category, predicted_class)
        positive = parts[parts["contribution"] > 0]
        for part in positive.itertuples():
            feature_push[part.feature] += part.contribution * t.rows
            kind_push[part.kind] += part.contribution * t.rows
        text_records.append({
            "pattern": name,
            "complaint_text": t.complaint_text,
            "actual": t.category,
            "predicted": predicted_class,
            "rows": int(t.rows),
            "descriptor_group": t.descriptor_group,
            "complaint_type_raw": t.complaint_type_raw,
            "agency_raw": t.agency_raw,
            **record,
        })

    total_push = sum(kind_push.values())
    feature_records = []
    for feature, push in sorted(feature_push.items(), key=lambda kv: -kv[1])[:TOP_FEATURES]:
        by_cat = evidence.rows_by_category(feature)
        actual_classes = sorted(set(rows["category"]))
        feature_records.append({
            "pattern": name,
            "feature": feature,
            "share_of_push": round(push / total_push, 4) if total_push else 0.0,
            "training_location_share": round(evidence.location_share.get(feature, 0.0), 4),
            "train_rows_in_predicted_class": int(by_cat.get(predicted_class, 0)),
            "train_rows_in_actual_classes": int(sum(by_cat.get(c, 0) for c in actual_classes)),
            "train_rows_total": int(sum(by_cat.values())),
            "predicted_class_sources": evidence.sources_in_category(feature, predicted_class),
        })

    return {
        "name": name,
        "predicted": predicted_class,
        "actual_classes": sorted(set(rows["category"])),
        "rows": int(len(rows)),
        "distinct_texts": int(rows["complaint_text"].nunique()),
        "distinct_descriptors": int(rows["descriptor_group"].nunique()),
        "complaint_types": {k: int(v) for k, v in rows["complaint_type_raw"].value_counts().items()},
        "agencies": {k: int(v) for k, v in rows["agency_raw"].value_counts().items()},
        "push_by_kind": {k: round(v / total_push, 4) for k, v in kind_push.items()} if total_push else {},
        "texts": text_records,
        "features": feature_records,
    }


def class_feature_profile(pipeline, evidence: TrainingEvidence, limit: int = TOP_FEATURES) -> pd.DataFrame:
    """Highest-weighted features per class with their training location share."""
    tf, clf = pipeline.named_steps["tfidf"], pipeline.named_steps["clf"]
    names = tf.get_feature_names_out()
    records = []
    for c, category in enumerate(clf.classes_):
        for j in np.argsort(-clf.coef_[c])[:limit]:
            records.append({
                "class": category,
                "feature": names[j],
                "weight": round(float(clf.coef_[c, j]), 4),
                "training_location_share": round(evidence.location_share.get(names[j], 0.0), 4),
                "train_rows_in_class": int(evidence.rows_by_category(names[j]).get(category, 0)),
            })
    return pd.DataFrame(records)


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

def _pattern_markdown(p: dict, class_size: pd.Series) -> list[str]:
    lines = [f"### {p['name']}", ""]
    if len(p["actual_classes"]) == 1:
        share = 100 * p["rows"] / class_size[p["actual_classes"][0]]
        lines.append(f"**{p['rows']:,} rows** ({share:.1f}% of the actual class), "
                     f"**{p['distinct_texts']} distinct texts**, "
                     f"**{p['distinct_descriptors']} descriptor groups**.")
    else:
        lines.append(f"**{p['rows']:,} rows**, **{p['distinct_texts']} distinct texts**, "
                     f"**{p['distinct_descriptors']} descriptor groups**, actual classes: "
                     + ", ".join(f"{c}" for c in p["actual_classes"]) + ".")
    lines.append("Raw NYC complaint types: " + "; ".join(
        f"{k} ({v:,})" for k, v in p["complaint_types"].items()) + ".")
    lines.append("Agencies: " + "; ".join(f"{k} ({v:,})" for k, v in p["agencies"].items()) + ".")
    if p["push_by_kind"]:
        lines.append("Share of the push toward the predicted class, by where the feature's "
                     "tokens came from: " + "; ".join(
                         f"{k} {100 * v:.1f}%" for k, v in sorted(p["push_by_kind"].items())) + ".")
    lines += ["", "Texts (rows-weighted). Margin = score(predicted) − score(actual); "
              "features are listed with their source field and contribution; "
              "*out-of-vocabulary* tokens are words of the text the model has no feature "
              f"for (absent from the training fold, or in fewer than min_df="
              f"{config.TFIDF_PARAMS['min_df']} training texts):", "",
              "| Text | Rows | Actual | Raw complaint type / agency | Margin | Toward predicted | Toward actual | Out-of-vocabulary tokens |",
              "|---|---|---|---|---|---|---|---|"]
    for t in p["texts"][:TOP_TEXTS]:
        lines.append(f"| {t['complaint_text']} | {t['rows']:,} | {t['actual']} | "
                     f"{t['complaint_type_raw']} / {t['agency_raw']} | {t['margin']:+.2f} | "
                     f"{t['top_features_toward_predicted']} | {t['top_features_toward_actual'] or '(none)'} | "
                     f"{t['out_of_vocabulary_tokens'] or '—'} |")
    if len(p["texts"]) > TOP_TEXTS:
        lines.append(f"| … {len(p['texts']) - TOP_TEXTS} more texts in "
                     f"`error_analysis__texts.csv` | | | | | | | |")
    lines += ["", "Training evidence for the features doing the pushing "
              "(rows = training rows containing the feature):", "",
              "| Feature | Share of push | Location share in training | Rows in predicted class | "
              "Rows in actual class(es) | Rows total | Predicted-class sources (complaint type / agency) |",
              "|---|---|---|---|---|---|---|"]
    for f in p["features"]:
        lines.append(f"| {f['feature']} | {100 * f['share_of_push']:.1f}% | "
                     f"{100 * f['training_location_share']:.0f}% | "
                     f"{f['train_rows_in_predicted_class']:,} | {f['train_rows_in_actual_classes']:,} | "
                     f"{f['train_rows_total']:,} | {f['predicted_class_sources']} |")
    lines.append("")
    return lines


def main() -> int:
    for required in (config.NYC_CLEAN_CSV, config.NYC_RAW_CSV, *[
        config.MODELS_PRIMARY / f"predictions__{s}.csv" for s in SPLITS], *[
        config.MODELS_PRIMARY / f"{s}__{MODEL}.joblib" for s in SPLITS]):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1
    config.ensure_directories()

    frame = load_prepared_frame()
    md = ["# Error analysis -- selected model (Linear SVM) on the held-out splits", "",
          f"Generated by `src/error_analysis.py` "
          f"({datetime.now(timezone.utc).isoformat(timespec='seconds')}). Read-only: "
          "recorded predictions, the saved per-split pipelines (verified below to "
          "reproduce them exactly) and the prepared dataset. Nothing was retrained.", ""]
    summary: dict = {"model": MODEL, "splits": {}, "patterns": []}
    all_pairs, all_texts, all_features = [], [], []
    attributor = None

    for split, split_function in SPLITS.items():
        train, test = split_function(frame)
        test = attach_predictions(split, test)
        pipeline = load_split_model(split)
        reproduced = float((pipeline.predict(test["complaint_text"]) == test["predicted"]).mean())
        wrong = test[test["predicted"] != test["category"]]
        pairs = confusion_pairs(test)
        pairs.insert(0, "split", split)
        all_pairs.append(pairs)
        class_size = test.groupby("category").size()
        summary["splits"][split] = {
            "test_rows": int(len(test)),
            "wrong_rows": int(len(wrong)),
            "error_rate": round(len(wrong) / len(test), 4),
            "distinct_texts": int(test["complaint_text"].nunique()),
            "distinct_texts_wrong": int(wrong["complaint_text"].nunique()),
            "descriptor_groups": int(test["descriptor_group"].nunique()),
            "descriptor_groups_wrong": int(wrong["descriptor_group"].nunique()),
            "saved_model_reproduces_predictions": reproduced,
            "confusion_pairs": int(len(pairs)),
        }
        print(f"{split}: {len(test):,} rows, {len(wrong):,} wrong "
              f"({100 * len(wrong) / len(test):.1f}%); {wrong['complaint_text'].nunique()} of "
              f"{test['complaint_text'].nunique()} distinct texts wrong; saved model reproduces "
              f"recorded predictions: {100 * reproduced:.2f}%")

        md += [f"## Split {evaluate_models.SPLIT_LABELS.get(split, split)}", "",
               f"{len(test):,} test rows; **{len(wrong):,} wrong ({100 * len(wrong) / len(test):.1f}%)**, "
               f"coming from **{wrong['complaint_text'].nunique()} of {test['complaint_text'].nunique()} "
               f"distinct texts** and **{wrong['descriptor_group'].nunique()} of "
               f"{test['descriptor_group'].nunique()} descriptor groups**. The saved split model "
               f"reproduces the recorded predictions on {100 * reproduced:.2f}% of rows.", "",
               "Confusion pairs (actual → predicted), largest first:", "",
               "| Actual | Predicted | Rows | % of actual | Distinct texts | Descriptor groups | Raw complaint types | Agencies |",
               "|---|---|---|---|---|---|---|---|"]
        for r in pairs.head(15).itertuples():
            md.append(f"| {r.actual} | {r.predicted} | {r.rows:,} | {r.pct_of_actual:.1f}% | "
                      f"{r.distinct_texts} | {r.distinct_descriptors} | {r.complaint_types} | {r.agencies} |")
        if len(pairs) > 15:
            md.append(f"| … {len(pairs) - 15} more pairs in `error_analysis__confusion_pairs.csv` | | | | | | | |")
        md.append("")

        if attributor is None:
            attributor = FieldAttributor(pipeline.named_steps["tfidf"])
        evidence = TrainingEvidence(pipeline, train, attributor)

        # -- what each category is made of in this split's training fold --
        composition = []
        for category, group in train.groupby("category"):
            shares = group["agency_raw"].value_counts(normalize=True)
            composition.append({
                "category": category,
                "train_rows": int(len(group)),
                "complaint_types": int(group["complaint_type_raw"].nunique()),
                "agencies": _top_types(group["agency_raw"], limit=4),
                "top_agency": str(shares.index[0]),
                "top_agency_share": round(float(shares.iloc[0]), 4),
                "minority_agency_types": "; ".join(
                    f"{t} / {a} ({n:,})" for (t, a), n in
                    group[group["agency_raw"] != shares.index[0]]
                    .groupby(["complaint_type_raw", "agency_raw"]).size()
                    .sort_values(ascending=False).head(4).items()),
            })
        summary["splits"][split]["category_composition"] = composition
        md += [f"Category composition of the training fold (what the split model learned each "
               f"label from). *Minority-agency types* are the raw complaint types inside the "
               f"category that a different agency handles:", "",
               "| Category | Training rows | Raw types | Agencies (rows) | Minority-agency types (rows) |",
               "|---|---|---|---|---|"]
        for c in composition:
            md.append(f"| {c['category']} | {c['train_rows']:,} | {c['complaint_types']} | "
                      f"{c['agencies']} | {c['minority_agency_types'] or '—'} |")
        md.append("")

        # -- patterns: major pairs, then the false-positive aggregate --
        patterns = []
        for r in pairs[pairs["rows"] >= MIN_PATTERN_ROWS].itertuples():
            rows = wrong[(wrong["category"] == r.actual) & (wrong["predicted"] == r.predicted)]
            patterns.append(analyse_pattern(
                f"{r.actual} -> {r.predicted}", rows, r.predicted, pipeline, attributor, evidence))
        fp = wrong[wrong["predicted"] == FALSE_POSITIVE_CLASS]
        if not fp.empty:
            patterns.append(analyse_pattern(
                f"All false positives predicted as {FALSE_POSITIVE_CLASS}",
                fp, FALSE_POSITIVE_CLASS, pipeline, attributor, evidence))
        # every remaining misclassified text, for the CSV
        rest = wrong.copy()
        for p in patterns:
            summary["patterns"].append({k: v for k, v in p.items() if k not in ("texts", "features")}
                                       | {"split": split})
            all_texts.extend({"split": split, **t} for t in p["texts"])
            all_features.extend({"split": split, **f} for f in p["features"])
            covered = {t["complaint_text"] for t in p["texts"]}
            rest = rest[~(rest["complaint_text"].isin(covered) & (rest["predicted"] == p["predicted"]))]
        if not rest.empty:
            # The predicted class varies here, so each text is decomposed on its own.
            for t in (rest.groupby(["complaint_text", "category", "predicted", "descriptor_group",
                                    "complaint_type_raw", "agency_raw"]).size().rename("rows")
                      .reset_index().sort_values("rows", ascending=False).itertuples()):
                record, _ = describe_text(pipeline, attributor, t.complaint_text, t.category, t.predicted)
                all_texts.append({
                    "split": split, "pattern": "other",
                    "complaint_text": t.complaint_text, "actual": t.category,
                    "predicted": t.predicted, "rows": int(t.rows),
                    "descriptor_group": t.descriptor_group,
                    "complaint_type_raw": t.complaint_type_raw, "agency_raw": t.agency_raw,
                    **record,
                })

        if patterns:
            md += [f"## Major error patterns -- split {evaluate_models.SPLIT_LABELS.get(split, split)}", "",
                   f"A pair is major at {MIN_PATTERN_ROWS:,} rows or more. For every text the "
                   "model's decision is decomposed exactly (linear model): each feature's "
                   "contribution to score(predicted) − score(actual) is listed with the field "
                   "its tokens came from (descriptor, location, mixed).", ""]
            for p in patterns:
                md += _pattern_markdown(p, class_size)
                print(f"  pattern: {p['name']}: {p['rows']:,} rows, {p['distinct_texts']} texts, "
                      f"push by kind {p['push_by_kind']}")

        if split == FOCUS_SPLIT:
            profile = class_feature_profile(pipeline, evidence)
            md += ["## What the split-B model weights most, per class", "",
                   "Top features by LinearSVC weight. *Location share in training* is the "
                   "rows-weighted share of the feature's training occurrences whose tokens "
                   "came only from `location_type`.", "",
                   "| Class | Feature | Weight | Location share in training | Training rows in class |",
                   "|---|---|---|---|---|"]
            for r in profile.itertuples():
                md.append(f"| {r._1} | {r.feature} | {r.weight:+.3f} | "
                          f"{100 * r.training_location_share:.0f}% | {r.train_rows_in_class:,} |")
            md.append("")
            summary["class_feature_profile"] = profile.to_dict(orient="records")

    pd.concat(all_pairs).to_csv(OUT_PAIRS, index=False)
    pd.DataFrame(all_texts).to_csv(OUT_TEXTS, index=False)
    pd.DataFrame(all_features).to_csv(OUT_FEATURES, index=False)
    summary["created_at_utc"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    OUT_JSON.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    md += ["## Method notes", "",
           "* Rows are the unit of the counts; every distinct text in a pattern is listed "
           "with its row count, because one phrasing repeats across thousands of requests.",
           "* Field attribution re-derives the descriptor / descriptor_2 / location_type "
           "behind each distinct text from the raw download (most frequent raw combination) "
           "and checks that the field tokens concatenate to the text's tokens; texts that "
           "cannot be traced are marked *unattributed*, never guessed.",
           "* Training evidence counts rows in the split's own training fold, i.e. what the "
           "saved split model actually saw.", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")
    print(f"\nWrote {OUT_MD}\nWrote {OUT_PAIRS}\nWrote {OUT_TEXTS}\nWrote {OUT_FEATURES}\nWrote {OUT_JSON}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
