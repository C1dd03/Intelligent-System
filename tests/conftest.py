"""Shared pytest fixtures and import path setup."""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SRC = PROJECT_ROOT / "src"

# Make the project's modules importable without installing a package.
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))


@pytest.fixture
def raw_frame() -> pd.DataFrame:
    """A small synthetic stand-in for the raw NYC 311 download.

    Deliberately messy: it contains a missing descriptor, sentinel values, an
    exact duplicate, an excluded complaint type, and a complaint type that is
    not in the mapping at all.
    """
    return pd.DataFrame([
        {"unique_key": "1", "complaint_type": "Street Condition",
         "descriptor": "Pothole", "descriptor_2": "N/A",
         "location_type": "Street", "agency": "DOT",
         "agency_name": "Department of Transportation"},
        {"unique_key": "2", "complaint_type": "Street Light Condition",
         "descriptor": "Street Light Out", "descriptor_2": None,
         "location_type": "Street", "agency": "DOT",
         "agency_name": "Department of Transportation"},
        {"unique_key": "3", "complaint_type": "Rodent",
         "descriptor": "Rat Sighting", "descriptor_2": "Unspecified",
         "location_type": "Residential Building", "agency": "DOHMH",
         "agency_name": "Department of Health and Mental Hygiene"},
        # exact content duplicate of row 1
        {"unique_key": "4", "complaint_type": "Street Condition",
         "descriptor": "Pothole", "descriptor_2": "N/A",
         "location_type": "Street", "agency": "DOT",
         "agency_name": "Department of Transportation"},
        # every text field is a sentinel -> unusable
        {"unique_key": "5", "complaint_type": "Sewer",
         "descriptor": "N/A", "descriptor_2": "(blank)",
         "location_type": "Unspecified", "agency": "DEP",
         "agency_name": "Department of Environmental Protection"},
        # explicitly excluded by design
        {"unique_key": "6", "complaint_type": "Panhandling",
         "descriptor": "N/A", "descriptor_2": None,
         "location_type": "Street", "agency": "NYPD",
         "agency_name": "New York City Police Department"},
        # not present in the mapping at all
        {"unique_key": "7", "complaint_type": "Totally Invented Type",
         "descriptor": "Something", "descriptor_2": None,
         "location_type": "Street", "agency": "XXX",
         "agency_name": "Unknown Agency"},
    ])


@pytest.fixture
def training_frame() -> pd.DataFrame:
    """A tiny but learnable dataset for pipeline tests.

    Each category has several clearly separable phrasings so a model can
    actually fit; the point is to exercise the plumbing, not to measure skill.
    """
    rows = [
        ("pothole street surface broken", "Road Infrastructure"),
        ("cracked road surface damaged", "Road Infrastructure"),
        ("broken pavement street defect", "Road Infrastructure"),
        ("road surface cave in street", "Road Infrastructure"),
        ("street light out dark", "Street Lighting & Signals"),
        ("lamp post not working light", "Street Lighting & Signals"),
        ("traffic signal broken light", "Street Lighting & Signals"),
        ("street lamp flickering light out", "Street Lighting & Signals"),
        ("garbage not collected bins", "Waste & Sanitation"),
        ("trash overflowing bins waste", "Waste & Sanitation"),
        ("missed collection garbage waste", "Waste & Sanitation"),
        ("rubbish dumped illegally waste", "Waste & Sanitation"),
        ("water leak pipe burst", "Water & Sewer"),
        ("sewer backup drain blocked", "Water & Sewer"),
        ("water main leaking pipe", "Water & Sewer"),
        ("drain overflowing sewer water", "Water & Sewer"),
    ]
    return pd.DataFrame(rows, columns=["complaint_text", "category"])
