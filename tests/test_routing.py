"""Tests for category -> service department routing.

Routing is the non-ML half of the system. Its contract is narrow but strict:
it must never raise, and anything it cannot place must reach a human.
"""

from __future__ import annotations

import pytest

import category_mapping
import routing


class TestValidCategories:
    def test_known_category_routes_to_its_department(self):
        assert routing.route("Road Infrastructure") == "Public Works Department"
        assert routing.route("Waste & Sanitation") == "Sanitation Department"
        assert routing.route("Water & Sewer") == "Water Services Department"

    @pytest.mark.parametrize("category", routing.known_categories())
    def test_every_configured_category_routes_somewhere_real(self, category):
        department = routing.route(category)

        assert department
        assert department != routing.FALLBACK_DEPARTMENT

    def test_several_categories_may_share_one_department(self):
        # This is exactly why the model predicts categories and not
        # departments: collapsing them would lose information.
        assert routing.route("Road Infrastructure") == \
            routing.route("Street Lighting & Signals")

    def test_surrounding_whitespace_is_tolerated(self):
        assert routing.route("  Road Infrastructure  ") == \
            "Public Works Department"


class TestFallback:
    def test_unknown_category_goes_to_manual_review(self):
        assert routing.route("Interdimensional Portal") == \
            routing.FALLBACK_DEPARTMENT

    def test_none_does_not_crash(self):
        assert routing.route(None) == routing.FALLBACK_DEPARTMENT

    def test_empty_string_does_not_crash(self):
        assert routing.route("") == routing.FALLBACK_DEPARTMENT
        assert routing.route("   ") == routing.FALLBACK_DEPARTMENT

    @pytest.mark.parametrize("value", [123, 4.5, [], {}, object()])
    def test_unexpected_types_do_not_crash(self, value):
        assert routing.route(value) == routing.FALLBACK_DEPARTMENT

    def test_routing_is_case_sensitive_by_design(self):
        # Categories come from the model's own class labels, so casing is
        # fixed. A mismatch should surface as manual review, not be silently
        # coerced into a possibly-wrong department.
        assert routing.route("road infrastructure") == \
            routing.FALLBACK_DEPARTMENT


class TestConfigurationIntegrity:
    def test_routing_table_covers_every_mapped_category(self):
        """Every category the data pipeline can produce must have a department.

        If this fails, some complaints would silently fall back to manual
        review forever.
        """
        missing = set(category_mapping.CATEGORIES) - set(routing.known_categories())

        assert not missing, f"categories with no department: {sorted(missing)}"

    def test_no_unreachable_routing_entries(self):
        """Every routing entry must correspond to a producible category."""
        unreachable = set(routing.known_categories()) - set(category_mapping.CATEGORIES)

        assert not unreachable, f"dead routing entries: {sorted(unreachable)}"

    def test_fallback_is_not_a_real_department(self):
        assert routing.FALLBACK_DEPARTMENT not in \
            set(routing.CATEGORY_TO_DEPARTMENT.values())

    def test_every_department_has_a_contact(self):
        for department in routing.known_departments():
            assert routing.contact_for(department), \
                f"no contact configured for {department}"

    def test_validate_against_detects_gaps(self):
        report = routing.validate_against(["Road Infrastructure", "Invented"])

        assert "Invented" in report["missing_from_routing_table"]
        assert "Road Infrastructure" not in report["missing_from_routing_table"]


class TestCategoryMapping:
    def test_maps_known_complaint_type(self):
        assert category_mapping.map_complaint_type("Street Condition") == \
            "Road Infrastructure"

    def test_matching_is_case_insensitive(self):
        # The source data mixes casing: "HEAT/HOT WATER" beside
        # "Street Condition".
        assert category_mapping.map_complaint_type("street condition") == \
            "Road Infrastructure"
        assert category_mapping.map_complaint_type("HEAT/HOT WATER") == \
            "Building Maintenance"

    def test_excluded_type_returns_none(self):
        assert category_mapping.map_complaint_type("Panhandling") is None
        assert category_mapping.is_excluded("Panhandling")

    def test_unknown_type_returns_none_but_is_not_marked_excluded(self):
        # The distinction matters: unmapped types are reported for review,
        # excluded ones are an intentional design decision.
        assert category_mapping.map_complaint_type("Invented Type") is None
        assert not category_mapping.is_excluded("Invented Type")

    def test_none_input_is_safe(self):
        assert category_mapping.map_complaint_type(None) is None
        assert not category_mapping.is_excluded(None)

    def test_near_duplicate_types_collapse_together(self):
        # The audit found both spellings live in the source data.
        assert category_mapping.map_complaint_type("Dirty Condition") == \
            category_mapping.map_complaint_type("Dirty Conditions")
