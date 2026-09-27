"""Inference-time sensitivity of the saved models to the `location_type` field.

THIS IS AN INFERENCE-TIME SENSITIVITY ANALYSIS. No model is retrained. The
saved per-split pipelines and the deployed pipeline are applied, unchanged, to
two versions of every test text:

    as trained : descriptor + descriptor_2 + location_type   (complaint_text)
    stripped   : descriptor + descriptor_2                    (location removed)

The stripped text is rebuilt from the raw fields behind each distinct
complaint_text (error_analysis.FieldAttributor), so exactly the location
field is removed and descriptor words that happen to look like locations
("sidewalk" in "Sidewalk Condition") are kept. A text that cannot be traced to
its raw fields is left unchanged and counted.

What this measures: how much of each model's held-out performance rests on
the location picklist. What it does NOT measure: how a model trained without
the field would perform; that needs an evaluation-only retraining and is out
of scope here.

Reported, per split and model
-----------------------------
  * accuracy and macro-F1 as trained vs stripped (compute_metrics, the same
    tested function as the comparison table)
  * prediction-change rate: rows and distinct texts whose prediction moved
  * transitions among moved rows: wrong->right, right->wrong, wrong->wrong
For the selected model (Linear SVM) additionally
  * per-class precision / recall / F1 before and after
  * the largest confusion pairs before and after
  * the largest prediction flows (actual, before -> after)
For the deployed pipeline (refit on all rows, so its scores here are
IN-SAMPLE): change rate and in-sample accuracy on both test sets and on the
full prepared dataset.

Outputs
-------
    reports/metrics/location_sensitivity.md
    reports/metrics/location_sensitivity.csv              per split x model
    reports/metrics/location_sensitivity__per_class.csv   Linear SVM per class
    reports/metrics/location_sensitivity__flows.csv       Linear SVM flows
    reports/metrics/location_sensitivity.json

Usage
-----
    python src/location_sensitivity.py
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import precision_recall_fscore_support

import config
import error_analysis
import evaluate_models

MODELS = tuple(evaluate_models.MODEL_LABELS)          # the four compared models
SELECTED = "linear_svm"
SPLITS = error_analysis.SPLITS                        # descriptor_disjoint, standard
DEPLOYED = config.MODELS_PRIMARY / "complaint_pipeline.joblib"

OUT_MD = config.REPORTS_METRICS / "location_sensitivity.md"
OUT_CSV = config.REPORTS_METRICS / "location_sensitivity.csv"
OUT_PER_CLASS = config.REPORTS_METRICS / "location_sensitivity__per_class.csv"
OUT_FLOWS = config.REPORTS_METRICS / "location_sensitivity__flows.csv"
OUT_JSON = config.REPORTS_METRICS / "location_sensitivity.json"


# ---------------------------------------------------------------------------
# Stripping
# ---------------------------------------------------------------------------

def strip_location(texts: pd.Series, attributor: error_analysis.FieldAttributor) -> tuple[pd.Series, dict]:
    """Rebuild every text from its descriptor fields only.

    Returns the stripped series (same index) and counts: distinct texts
    traced, distinct texts left unchanged because they could not be traced,
    and distinct texts that became empty because they consisted of location
    only. An empty text reaches the model as an all-zero TF-IDF vector.
    """
    stripped, untraced, emptied = {}, 0, 0
    for text in texts.unique():
        fields = attributor.source_fields(text)
        if fields is None:
            stripped[text] = text
            untraced += 1
            continue
        rebuilt = " ".join(part for part in fields[:2] if part).strip()
        stripped[text] = rebuilt
        if not rebuilt:
            emptied += 1
    stats = {
        "distinct_texts": int(texts.nunique()),
        "traced": int(texts.nunique() - untraced),
        "untraced_kept_as_is": untraced,
        "emptied_location_only": emptied,
    }
    return texts.map(stripped), stats


# ---------------------------------------------------------------------------
# Measurement
# ---------------------------------------------------------------------------

def transitions(actual: pd.Series, before: pd.Series, after: pd.Series) -> dict:
    moved = before != after
    return {
        "rows_changed": int(moved.sum()),
        "change_rate": round(float(moved.mean()), 4),
        "wrong_to_right": int(((before != actual) & (after == actual)).sum()),
        "right_to_wrong": int(((before == actual) & (after != actual)).sum()),
        "wrong_to_wrong": int((moved & (before != actual) & (after != actual)).sum()),
    }


def per_class_table(actual, before, after, labels) -> pd.DataFrame:
    rows = []
    for name, pred in (("as_trained", before), ("stripped", after)):
        p, r, f, s = precision_recall_fscore_support(actual, pred, labels=labels, zero_division=0)
        for label, pi, ri, fi, si in zip(labels, p, r, f, s):
            rows.append({"class": label, "version": name, "precision": round(float(pi), 4),
                         "recall": round(float(ri), 4), "f1": round(float(fi), 4), "support": int(si)})
    table = pd.DataFrame(rows).pivot(index="class", columns="version",
                                     values=["precision", "recall", "f1"])
    table.columns = [f"{metric}_{version}" for metric, version in table.columns]
    table["support"] = pd.Series(dict(zip(labels, s)))
    for metric in ("precision", "recall", "f1"):
        table[f"{metric}_change"] = (table[f"{metric}_stripped"] - table[f"{metric}_as_trained"]).round(4)
    return table.reset_index()


def flows(test: pd.DataFrame, before: pd.Series, after: pd.Series, limit: int = 12) -> pd.DataFrame:
    moved = test[(before != after).to_numpy()].copy()
    moved["before"] = before[before != after].to_numpy()
    moved["after"] = after[before != after].to_numpy()
    if moved.empty:
        return pd.DataFrame(columns=["actual", "before", "after", "rows", "distinct_texts", "transition"])
    table = (moved.groupby(["category", "before", "after"])
             .agg(rows=("complaint_text", "size"), distinct_texts=("complaint_text", "nunique"),
                  example=("complaint_text", lambda s: s.value_counts().index[0]))
             .reset_index().rename(columns={"category": "actual"}))
    table["transition"] = [
        "wrong->right" if a == af else ("right->wrong" if a == b else "wrong->wrong")
        for a, b, af in zip(table["actual"], table["before"], table["after"])
    ]
    return table.sort_values("rows", ascending=False).head(limit).reset_index(drop=True)


def _fmt(x: float) -> str:
    return f"{x:.4f}"


def main() -> int:
    for required in (config.NYC_CLEAN_CSV, config.NYC_RAW_CSV, DEPLOYED, *[
        config.MODELS_PRIMARY / f"{s}__{m}.joblib" for s in SPLITS for m in MODELS], *[
        config.MODELS_PRIMARY / f"predictions__{s}.csv" for s in SPLITS]):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1
    config.ensure_directories()

    frame = error_analysis.load_prepared_frame()
    attributor = error_analysis.FieldAttributor(
        joblib.load(config.MODELS_PRIMARY / f"descriptor_disjoint__{SELECTED}.joblib").named_steps["tfidf"])
    labels = sorted(frame["category"].unique())

    records, per_class_frames, flow_frames = [], [], []
    summary = {"analysis": "inference-time location sensitivity (no retraining)",
               "splits": {}, "deployed": {}}
    md = ["# Inference-time sensitivity to `location_type` -- NYC 311 (primary dataset)", "",
          f"Generated by `src/location_sensitivity.py` "
          f"({datetime.now(timezone.utc).isoformat(timespec='seconds')}).", "",
          "**This is an inference-time sensitivity analysis, not a model trained without "
          "location features.** Every saved pipeline is applied unchanged to two versions of "
          "each held-out text: *as trained* (descriptor + descriptor_2 + location_type) and "
          "*stripped* (descriptor + descriptor_2, the location field removed by rebuilding the "
          "text from its raw fields). It measures how much of the held-out score rests on the "
          "location picklist; it does not say how a model fitted without the field would do.", ""]

    for split, split_function in SPLITS.items():
        _, test = split_function(frame)
        test = test.reset_index(drop=True)
        stripped, strip_stats = strip_location(test["complaint_text"], attributor)
        recorded = pd.read_csv(config.MODELS_PRIMARY / f"predictions__{split}.csv")
        split_label = evaluate_models.SPLIT_LABELS.get(split, split)
        summary["splits"][split] = {"test_rows": int(len(test)), "strip": strip_stats, "models": {}}
        md += [f"## Split {split_label}", "",
               f"{len(test):,} test rows, {strip_stats['distinct_texts']} distinct texts: "
               f"{strip_stats['traced']} traced to their raw fields and stripped, "
               f"{strip_stats['untraced_kept_as_is']} untraceable (kept as is), "
               f"{strip_stats['emptied_location_only']} became empty (location only).", "",
               "| Model | Accuracy as trained | Accuracy stripped | Δ | Macro-F1 as trained | Macro-F1 stripped | Δ | Rows changed | Change rate | wrong→right | right→wrong | wrong→wrong |",
               "|---|---|---|---|---|---|---|---|---|---|---|---|"]
        print(f"{split}: {len(test):,} rows; strip stats {strip_stats}")

        for model in MODELS:
            pipeline = joblib.load(config.MODELS_PRIMARY / f"{split}__{model}.joblib")
            rec = recorded[recorded["model"] == model]
            assert rec["y_true"].tolist() == test["category"].tolist(), (split, model)
            before = pd.Series(pipeline.predict(test["complaint_text"]))
            reproduced = float((before.to_numpy() == rec["y_pred"].to_numpy()).mean())
            after = pd.Series(pipeline.predict(stripped))
            m_before = evaluate_models.compute_metrics(test["category"], before)
            m_after = evaluate_models.compute_metrics(test["category"], after)
            moved = transitions(test["category"], before, after)
            texts_changed = int(test.loc[(before != after).to_numpy(), "complaint_text"].nunique())
            record = {
                "split": split, "model": model,
                "model_label": evaluate_models.MODEL_LABELS[model],
                "reproduces_recorded_predictions": round(reproduced, 4),
                "accuracy_as_trained": round(m_before["accuracy"], 4),
                "accuracy_stripped": round(m_after["accuracy"], 4),
                "accuracy_change": round(m_after["accuracy"] - m_before["accuracy"], 4),
                "f1_macro_as_trained": round(m_before["f1_macro"], 4),
                "f1_macro_stripped": round(m_after["f1_macro"], 4),
                "f1_macro_change": round(m_after["f1_macro"] - m_before["f1_macro"], 4),
                "distinct_texts_changed": texts_changed,
                **moved,
            }
            records.append(record)
            summary["splits"][split]["models"][model] = record
            md.append(f"| {record['model_label']} | {_fmt(record['accuracy_as_trained'])} | "
                      f"{_fmt(record['accuracy_stripped'])} | {record['accuracy_change']:+.4f} | "
                      f"{_fmt(record['f1_macro_as_trained'])} | {_fmt(record['f1_macro_stripped'])} | "
                      f"{record['f1_macro_change']:+.4f} | {record['rows_changed']:,} | "
                      f"{100 * record['change_rate']:.1f}% ({texts_changed} texts) | "
                      f"{record['wrong_to_right']:,} | {record['right_to_wrong']:,} | {record['wrong_to_wrong']:,} |")
            print(f"  {model:<20} reproduces {100 * reproduced:.2f}%  acc {m_before['accuracy']:.4f} -> "
                  f"{m_after['accuracy']:.4f}  macro-F1 {m_before['f1_macro']:.4f} -> {m_after['f1_macro']:.4f}  "
                  f"changed {100 * moved['change_rate']:.1f}%")

            if model == SELECTED:
                # Rows whose text has NO active feature in this model's vocabulary
                # get an intercept-only prediction. Stripping can create such rows
                # when every descriptor word is held out or was dropped by min_df.
                tf = pipeline.named_steps["tfidf"]
                empty_before = np.asarray((tf.transform(test["complaint_text"]) > 0).sum(axis=1)).ravel() == 0
                empty_after = np.asarray((tf.transform(stripped) > 0).sum(axis=1)).ravel() == 0
                default_class = str(pipeline.predict([""])[0])
                zero = {
                    "rows_without_active_feature_as_trained": int(empty_before.sum()),
                    "rows_without_active_feature_stripped": int(empty_after.sum()),
                    "texts_without_active_feature_stripped": int(test.loc[empty_after, "complaint_text"].nunique()),
                    "intercept_only_prediction": default_class,
                    "stripped_rows_predicted_as_default_class": int((after.to_numpy() == default_class).sum()),
                    "stripped_rows_predicted_as_default_class_correct": int(
                        ((after.to_numpy() == default_class) & (test["category"].to_numpy() == default_class)).sum()),
                }
                record.update(zero)
                summary["splits"][split]["models"][model].update(zero)
                md += ["", f"Rows with **no active feature** in the Linear SVM's vocabulary (their prediction "
                       f"is the intercept-only class, *{default_class}*): as trained "
                       f"{zero['rows_without_active_feature_as_trained']:,}; stripped "
                       f"{zero['rows_without_active_feature_stripped']:,} rows / "
                       f"{zero['texts_without_active_feature_stripped']} texts. After stripping, "
                       f"{zero['stripped_rows_predicted_as_default_class']:,} rows are predicted as "
                       f"*{default_class}*, of which {zero['stripped_rows_predicted_as_default_class_correct']:,} "
                       f"actually are."]
                print(f"    no active feature: as trained {zero['rows_without_active_feature_as_trained']:,}, "
                      f"stripped {zero['rows_without_active_feature_stripped']:,} rows "
                      f"({zero['texts_without_active_feature_stripped']} texts); default class {default_class}")
                table = per_class_table(test["category"], before, after, labels)
                table.insert(0, "split", split)
                per_class_frames.append(table)
                fl = flows(test, before, after)
                fl.insert(0, "split", split)
                flow_frames.append(fl)
                md += ["", f"Linear SVM per class, split {split_label} (Δ = stripped − as trained):", "",
                       "| Class | Support | Precision | Δ | Recall | Δ | F1 | Δ |",
                       "|---|---|---|---|---|---|---|---|"]
                for r in table.itertuples():
                    md.append(f"| {r._2} | {r.support:,} | {_fmt(r.precision_as_trained)} → {_fmt(r.precision_stripped)} | "
                              f"{r.precision_change:+.4f} | {_fmt(r.recall_as_trained)} → {_fmt(r.recall_stripped)} | "
                              f"{r.recall_change:+.4f} | {_fmt(r.f1_as_trained)} → {_fmt(r.f1_stripped)} | {r.f1_change:+.4f} |")
                md += ["", "Largest confusion pairs, as trained → stripped:", "",
                       "| Actual | Predicted | Rows as trained | Rows stripped |", "|---|---|---|---|"]
                cb = evaluate_models.top_confusions(test["category"], before, labels, limit=100).set_index(["actual", "predicted"])["count"]
                ca = evaluate_models.top_confusions(test["category"], after, labels, limit=100).set_index(["actual", "predicted"])["count"]
                union = pd.concat([cb.rename("before"), ca.rename("after")], axis=1).fillna(0).astype(int)
                union["max"] = union.max(axis=1)
                for (a, p), r in union.sort_values("max", ascending=False).head(10).iterrows():
                    md.append(f"| {a} | {p} | {r['before']:,} | {r['after']:,} |")
                md += ["", "Largest prediction flows among moved rows (actual; before → after):", "",
                       "| Actual | Before | After | Rows | Texts | Transition | Example text |",
                       "|---|---|---|---|---|---|---|"]
                for r in fl.itertuples():
                    md.append(f"| {r.actual} | {r.before} | {r.after} | {r.rows:,} | {r.distinct_texts} | "
                              f"{r.transition} | {r.example} |")
        md.append("")

    # ---- deployed pipeline: in-sample change rate ----
    deployed = joblib.load(DEPLOYED)
    md += ["## Deployed pipeline (calibrated Linear SVM refit on all 203,000 rows)", "",
           "**In-sample.** The deployed model has seen every row below, so its accuracy here is "
           "a training-set figure and is reported only to show the size of the change, not as "
           "held-out performance.", "",
           "| Rows scored | Accuracy as trained | Accuracy stripped | Rows changed | Change rate | Texts changed |",
           "|---|---|---|---|---|---|"]
    for name, subset in (("split B test rows", SPLITS["descriptor_disjoint"](frame)[1]),
                         ("split A test rows", SPLITS["standard"](frame)[1]),
                         ("all prepared rows", frame)):
        subset = subset.reset_index(drop=True)
        stripped, _ = strip_location(subset["complaint_text"], attributor)
        before = pd.Series(deployed.predict(subset["complaint_text"]))
        after = pd.Series(deployed.predict(stripped))
        acc_b = float((before == subset["category"]).mean())
        acc_a = float((after == subset["category"]).mean())
        moved = transitions(subset["category"], before, after)
        texts_changed = int(subset.loc[(before != after).to_numpy(), "complaint_text"].nunique())
        summary["deployed"][name] = {"rows": int(len(subset)), "in_sample_accuracy_as_trained": round(acc_b, 4),
                                     "in_sample_accuracy_stripped": round(acc_a, 4),
                                     "distinct_texts_changed": texts_changed, **moved}
        md.append(f"| {name} ({len(subset):,}) | {_fmt(acc_b)} | {_fmt(acc_a)} | {moved['rows_changed']:,} | "
                  f"{100 * moved['change_rate']:.1f}% | {texts_changed} |")
        print(f"deployed on {name}: in-sample acc {acc_b:.4f} -> {acc_a:.4f}, changed {100 * moved['change_rate']:.1f}%")
    md.append("")

    pd.DataFrame(records).to_csv(OUT_CSV, index=False)
    pd.concat(per_class_frames).to_csv(OUT_PER_CLASS, index=False)
    pd.concat(flow_frames).to_csv(OUT_FLOWS, index=False)
    summary["created_at_utc"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    OUT_JSON.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    md += ["## Method notes", "",
           "* Stripping rebuilds each distinct text from the most frequent raw "
           "(descriptor, descriptor_2, location_type) combination behind it and drops the "
           "third field; nothing is deleted by token matching, so descriptor words such as "
           "\"sidewalk\" in *Sidewalk Condition* are kept.",
           "* All models are the saved artifacts; `reproduces_recorded_predictions` in the CSV "
           "confirms each one still returns the recorded held-out predictions on the as-trained text.",
           "* Metrics use `evaluate_models.compute_metrics`, the same function as the comparison table.", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")
    print(f"\nWrote {OUT_MD}\nWrote {OUT_CSV}\nWrote {OUT_PER_CLASS}\nWrote {OUT_FLOWS}\nWrote {OUT_JSON}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
