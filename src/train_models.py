"""Train the four classifiers under two evaluation regimes.

Pipeline (identical for every model)
------------------------------------
    complaint_text -> TfidfVectorizer -> classifier -> category

TF-IDF lives INSIDE the sklearn Pipeline, so it is fitted on the training fold
only. This makes it structurally impossible to fit the vectorizer on test data,
which is the leakage the brief warns about.

Two splits
----------
Split A -- "standard": 80/20 hold-out grouped on complaint_text, so no
    identical phrasing spans train/test. Measures the operational ceiling
    with realistic class frequencies. (Not a plain stratified split -- with
    only ~1,400 distinct phrasings a random split would put identical text
    on both sides and measure memorisation.)

Split B -- "descriptor_disjoint": grouped on the raw descriptor string, so no
    descriptor appears in both train and test. The model cannot recognise a
    memorised phrase; it has to generalise from shared words -- e.g. from
    "branch or limb has fallen down" to "entire tree has fallen down".

Because the source text is a controlled vocabulary, the gap between A and B is
the quantity of real interest. Reporting only A would overstate what the model
has learned.

Outputs
-------
    models/primary/<split>__<model>.joblib      fitted pipelines
    models/primary/predictions__<split>.csv     y_true / y_pred per model
    models/primary/split_manifest.json          exact split composition

Usage
-----
    python src/train_models.py
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone

import joblib
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

import config


def build_models() -> dict[str, object]:
    """The four classifiers required by the comparison.

    `class_weight='balanced'` throughout: the categories remain uneven even
    after capping, and without it the majority classes dominate recall.
    """
    # The tree models are imported here, not at module level, on purpose.
    # Their compiled extension (sklearn/tree/_criterion*.pyd) is unsigned and
    # Windows Smart App Control has intermittently refused to load it. With a
    # module-level import that refusal broke every importer of this module
    # (predict-side tests, split helpers, finalize, CFPB check) even though
    # none of them need a tree model. Deferring the import confines any such
    # failure to the code that actually fits a Decision Tree / Random Forest.
    # Hyperparameters and behaviour are unchanged.
    from sklearn.ensemble import RandomForestClassifier
    from sklearn.tree import DecisionTreeClassifier

    return {
        "logistic_regression": LogisticRegression(
            max_iter=2000,
            class_weight="balanced",
            random_state=config.SEED,
        ),
        "decision_tree": DecisionTreeClassifier(
            class_weight="balanced",
            random_state=config.SEED,
        ),
        "random_forest": RandomForestClassifier(
            n_estimators=200,
            class_weight="balanced",
            n_jobs=-1,
            random_state=config.SEED,
        ),
        "linear_svm": LinearSVC(
            class_weight="balanced",
            random_state=config.SEED,
        ),
    }


def make_pipeline(classifier) -> Pipeline:
    return Pipeline([
        ("tfidf", TfidfVectorizer(**config.TFIDF_PARAMS)),
        ("clf", classifier),
    ])


def split_standard(frame: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """80/20 hold-out, grouped on the complaint text itself.

    Not a plain stratified split. Because the feature fields are controlled
    picklists, ~306k mapped rows contain only 1,481 distinct phrasings, so a
    random split would put identical text on both sides and the score would
    measure memorisation. Grouping on complaint_text keeps every occurrence of
    a phrasing wholly in train or wholly in test, which is what the brief
    requires, while preserving realistic class frequencies.

    This is the OPERATIONAL metric: how well the system classifies incoming
    requests, weighted by how often each phrasing actually occurs.
    """
    splitter = GroupShuffleSplit(
        n_splits=1,
        test_size=config.TEST_SIZE,
        random_state=config.SEED,
    )
    train_idx, test_idx = next(
        splitter.split(frame, frame["category"], groups=frame["complaint_text"])
    )
    return frame.iloc[train_idx].copy(), frame.iloc[test_idx].copy()


def split_descriptor_disjoint(frame: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Group-aware split: a descriptor string lands wholly in train or test."""
    splitter = GroupShuffleSplit(
        n_splits=1,
        test_size=config.TEST_SIZE,
        random_state=config.SEED,
    )
    train_idx, test_idx = next(
        splitter.split(frame, frame["category"], groups=frame["descriptor_group"])
    )
    return frame.iloc[train_idx].copy(), frame.iloc[test_idx].copy()


def verify_split(name: str, train: pd.DataFrame, test: pd.DataFrame) -> dict:
    """Check the split is sound and record exactly what it contains."""
    train_texts = set(train["complaint_text"])
    test_texts = set(test["complaint_text"])
    text_overlap = train_texts & test_texts

    train_groups = set(train["descriptor_group"].astype(str))
    test_groups = set(test["descriptor_group"].astype(str))
    group_overlap = train_groups & test_groups

    train_cats = set(train["category"])
    test_cats = set(test["category"])
    missing_in_train = test_cats - train_cats
    missing_in_test = train_cats - test_cats

    print(f"  train {len(train):,} / test {len(test):,}")
    print(f"  complaint_text overlap : {len(text_overlap):,}")
    print(f"  descriptor overlap     : {len(group_overlap):,}")

    # No identical complaint text may EVER span the split, under either
    # regime. This is the brief's core no-duplicate-leakage requirement.
    if text_overlap:
        raise AssertionError(
            f"split {name!r} leaked {len(text_overlap)} identical complaint "
            f"texts across train/test"
        )

    if name == "descriptor_disjoint" and group_overlap:
        raise AssertionError(
            f"descriptor_disjoint split leaked {len(group_overlap)} descriptors "
            f"across train/test"
        )

    if missing_in_train:
        # The model cannot possibly predict a class it never saw. This is a
        # real risk of a group-aware split and must not pass silently.
        print(f"  WARNING categories in test but not train: "
              f"{sorted(missing_in_train)}")
    if missing_in_test:
        print(f"  NOTE categories in train but not test: "
              f"{sorted(missing_in_test)}")

    return {
        "train_rows": int(len(train)),
        "test_rows": int(len(test)),
        "complaint_text_overlap": int(len(text_overlap)),
        "descriptor_overlap": int(len(group_overlap)),
        "train_categories": sorted(train_cats),
        "test_categories": sorted(test_cats),
        "categories_missing_from_train": sorted(missing_in_train),
        "categories_missing_from_test": sorted(missing_in_test),
        "train_distribution": {
            str(k): int(v) for k, v in train["category"].value_counts().items()
        },
        "test_distribution": {
            str(k): int(v) for k, v in test["category"].value_counts().items()
        },
    }


def train_split(name: str, train: pd.DataFrame, test: pd.DataFrame) -> pd.DataFrame:
    """Fit every model on this split; return tidy predictions."""
    x_train, y_train = train["complaint_text"], train["category"]
    x_test, y_test = test["complaint_text"], test["category"]

    records = []
    for model_name, classifier in build_models().items():
        pipeline = make_pipeline(classifier)

        started = time.time()
        pipeline.fit(x_train, y_train)
        fit_seconds = time.time() - started

        predicted = pipeline.predict(x_test)

        vocab = len(pipeline.named_steps["tfidf"].vocabulary_)
        print(f"    {model_name:<22} fit {fit_seconds:6.1f}s  "
              f"vocab {vocab:,}")

        path = config.MODELS_PRIMARY / f"{name}__{model_name}.joblib"
        joblib.dump(pipeline, path)

        records.append(pd.DataFrame({
            "split": name,
            "model": model_name,
            "y_true": y_test.to_numpy(),
            "y_pred": predicted,
            "fit_seconds": round(fit_seconds, 2),
        }))

    return pd.concat(records, ignore_index=True)


def main() -> int:
    if not config.NYC_CLEAN_CSV.exists():
        print(f"ERROR: {config.NYC_CLEAN_CSV} not found. "
              f"Run data_preparation.py first.", file=sys.stderr)
        return 1

    config.ensure_directories()
    frame = pd.read_csv(config.NYC_CLEAN_CSV)
    frame["complaint_text"] = frame["complaint_text"].astype(str)
    frame["descriptor_group"] = frame["descriptor_group"].fillna("__missing__").astype(str)

    print(f"Loaded {len(frame):,} rows, "
          f"{frame['category'].nunique()} categories, "
          f"{frame['descriptor_group'].nunique():,} descriptor groups\n")

    splitters = {
        "standard": split_standard,
        "descriptor_disjoint": split_descriptor_disjoint,
    }

    manifest = {
        "trained_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "seed": config.SEED,
        "test_size": config.TEST_SIZE,
        "tfidf_params": {k: list(v) if isinstance(v, tuple) else v
                         for k, v in config.TFIDF_PARAMS.items()},
        "total_rows": int(len(frame)),
        "splits": {},
    }

    all_predictions = []
    for name, splitter in splitters.items():
        print(f"Split '{name}':")
        train, test = splitter(frame)
        manifest["splits"][name] = verify_split(name, train, test)

        predictions = train_split(name, train, test)
        predictions.to_csv(
            config.MODELS_PRIMARY / f"predictions__{name}.csv", index=False
        )
        all_predictions.append(predictions)
        print()

    combined = pd.concat(all_predictions, ignore_index=True)
    combined.to_csv(config.MODELS_PRIMARY / "predictions__all.csv", index=False)

    manifest_path = config.MODELS_PRIMARY / "split_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print(f"Saved predictions and {len(build_models()) * len(splitters)} "
          f"fitted pipelines -> {config.MODELS_PRIMARY}")
    print(f"Saved split manifest -> {manifest_path}")
    print("\nNext: python src/evaluate_models.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
