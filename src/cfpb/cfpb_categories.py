"""Category and routing configuration for the CFPB secondary corpus.

SECONDARY DATASET -- kept entirely separate from the primary NYC 311 system.
Different domain (financial services), different labels, different departments.
The two are never merged and never share a model.

The CFPB `Product` field is already a sensible label set; the only change made
here is shortening the official names, which are long enough to make tables and
confusion-matrix axes unreadable. No products are merged, so the classification
task is unchanged.
"""

from __future__ import annotations

# Official CFPB `Product` value -> short label used in this project's reports.
PRODUCT_TO_CATEGORY: dict[str, str] = {
    "Credit reporting or other personal consumer reports": "Credit Reporting",
    "Credit reporting, credit repair services, or other personal consumer reports":
        "Credit Reporting",
    "Debt collection": "Debt Collection",
    "Credit card": "Credit Card",
    "Credit card or prepaid card": "Credit Card",
    "Checking or savings account": "Bank Account",
    "Bank account or service": "Bank Account",
    "Money transfer, virtual currency, or money service": "Money Transfer",
    "Money transfers": "Money Transfer",
    "Mortgage": "Mortgage",
    "Vehicle loan or lease": "Vehicle Loan",
    "Student loan": "Student Loan",
    "Payday loan, title loan, personal loan, or advance loan": "Personal Loan",
    "Payday loan, title loan, or personal loan": "Personal Loan",
    "Payday loan": "Personal Loan",
    "Consumer Loan": "Personal Loan",
    "Prepaid card": "Prepaid Card",
    "Debt or credit management": "Debt Management",
    "Other financial service": "Other Financial Service",
}


# --------------------------------------------------------------------------
# category -> handling department
#
# PROJECT-DEFINED destinations, exactly as in the primary system. These are not
# the internal structure of the CFPB or of any financial institution.
# --------------------------------------------------------------------------
CATEGORY_TO_DEPARTMENT: dict[str, str] = {
    "Credit Reporting":        "Credit Bureau Disputes Unit",
    "Debt Collection":         "Collections Compliance Team",
    "Credit Card":             "Card Services Department",
    "Prepaid Card":            "Card Services Department",
    "Bank Account":            "Retail Banking Support",
    "Money Transfer":          "Payments & Transfers Team",
    "Mortgage":                "Mortgage Servicing Department",
    "Vehicle Loan":            "Auto Lending Department",
    "Student Loan":            "Education Lending Department",
    "Personal Loan":           "Consumer Lending Department",
    "Debt Management":         "Collections Compliance Team",
    "Other Financial Service": "General Financial Services Desk",
}

FALLBACK_DEPARTMENT = "Needs Manual Review"

CATEGORIES: tuple[str, ...] = tuple(sorted(set(PRODUCT_TO_CATEGORY.values())))

_NORMALISED = {k.strip().lower(): v for k, v in PRODUCT_TO_CATEGORY.items()}


def map_product(product: object) -> str | None:
    """Map a raw CFPB Product to this project's short label, or None."""
    if product is None:
        return None
    return _NORMALISED.get(str(product).strip().lower())


def route(category: object) -> str:
    """Map a predicted category to a handling department.

    Same contract as the primary router: never raises, and anything unknown
    goes to a human.
    """
    if category is None:
        return FALLBACK_DEPARTMENT
    key = str(category).strip()
    if not key:
        return FALLBACK_DEPARTMENT
    return CATEGORY_TO_DEPARTMENT.get(key, FALLBACK_DEPARTMENT)
