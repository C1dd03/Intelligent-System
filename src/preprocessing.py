"""Text normalisation shared by both corpora.

This is the ONLY module the NYC 311 (primary) and CFPB (secondary) tracks have
in common. They share the normalisation *logic* so the comparison between them
is fair. They never share fitted state: each track fits its own vectorizer on
its own training data.

Design note -- why these steps and not others
---------------------------------------------
Each step below earns its place. Techniques that are commonly applied by
reflex but would not help here are deliberately omitted and the reason is
recorded, because the project brief asks for justification rather than a
kitchen-sink pipeline.

Applied:

  lowercase          NYC 311 casing is inconsistent between agencies --
                     `HEAT/HOT WATER` sits beside `Street Condition`. Without
                     folding case, TF-IDF would treat those as separate
                     vocabularies.

  sentinel removal   `N/A`, `Unspecified`, `(blank)` are missing values wearing
                     a text costume. Left alone they become high-frequency
                     tokens that carry no signal.

  separator split    `/` and `-` join real words in this data
                     (`PAINT/PLASTER`, `Noise-Residential`). Converting them to
                     spaces lets the tokenizer see `paint` and `plaster`
                     separately, which is what makes generalisation across
                     related descriptors possible.

  punctuation strip  Remaining punctuation carries no categorical signal.

  whitespace squash  Normalises the join between concatenated fields.

Not applied:

  stemming /         The NYC vocabulary is small and controlled; stemming would
  lemmatisation      collapse distinct terms (`leak`/`leaking` already share a
                     TF-IDF bigram context) for no measurable gain, and it adds
                     a dependency. Revisit only if the error analysis shows
                     morphological variants are actually hurting.

  stop-word removal  Handled inside TfidfVectorizer via `stop_words='english'`
                     rather than as a separate pass here, so the vectorizer and
                     the stored pipeline stay consistent at prediction time.

  number stripping   Digits are kept. In CFPB narratives they appear inside
                     redactions (`XXXX`) and amounts that can be informative.
"""

from __future__ import annotations

import re

import pandas as pd

import config

# Characters that join words in this data and must become spaces, not be
# deleted, or two words would fuse into one nonsense token.
_SEPARATORS = re.compile(r"[/\-_,;:()\[\]]+")

# Anything that is not a letter, digit or space, after separators are handled.
_NON_ALNUM = re.compile(r"[^a-z0-9\s]+")

_WHITESPACE = re.compile(r"\s+")


def normalize_series(series: pd.Series) -> pd.Series:
    """Normalise a whole column at once.

    Vectorised because this runs over hundreds of thousands of rows. The
    scalar `normalize_text` below delegates here so training and prediction
    can never drift apart.
    """
    text = series.astype("string").fillna("")

    text = text.str.strip().str.lower()

    # Sentinels become empty BEFORE anything else, so that e.g. "N/A" is not
    # first rewritten to "n a" and then treated as real words.
    text = text.mask(text.isin(config.NULL_SENTINELS), "")

    text = text.str.replace(_SEPARATORS, " ", regex=True)
    text = text.str.replace(_NON_ALNUM, " ", regex=True)
    text = text.str.replace(_WHITESPACE, " ", regex=True)

    return text.str.strip().fillna("")


def normalize_text(value: object) -> str:
    """Normalise a single string -- used at prediction time.

    Routed through the same implementation as training to guarantee identical
    behaviour. A mismatch here is a classic source of train/serve skew.
    """
    if value is None:
        return ""
    return normalize_series(pd.Series([value], dtype="object")).iloc[0]


def combine_fields(frame: pd.DataFrame, columns: list[str]) -> pd.Series:
    """Normalise each field, then join them into one complaint_text column.

    Fields are normalised individually before joining so that a sentinel in one
    field cannot contaminate its neighbours.
    """
    missing = [c for c in columns if c not in frame.columns]
    if missing:
        raise KeyError(f"columns not present in frame: {missing}")

    parts = [normalize_series(frame[column]) for column in columns]

    combined = parts[0]
    for part in parts[1:]:
        combined = combined.str.cat(part, sep=" ")

    combined = combined.str.replace(_WHITESPACE, " ", regex=True).str.strip()
    return combined


def is_usable(series: pd.Series) -> pd.Series:
    """Boolean mask of rows whose normalised text can actually be classified."""
    return series.str.len() >= config.MIN_TEXT_LENGTH
