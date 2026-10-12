"""Tests for feedback capture and human validation (src/feedback/).

A throwaway router is built from synthetic data (as in test_end_to_end) and
paired with a temporary SQLite database, so the tests never touch the
deployed artifact or the project database. They check: the complaint is
stored as typed; the prediction is preserved -- byte for byte -- after a
correction and cannot be updated or deleted; confirmed / corrected / referred
decisions produce the right final category and, through the existing routing
table, the right department; model version, artifact hash, threshold and
confidence are recorded; reviews are append-only while data-quality fields
stay editable; blind labelling withholds the suggestion and records it; the
export is versioned and groups duplicates; nothing in the package can train;
and the HTTP API round-trips the same flow.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import sqlite3
import threading
from http.client import HTTPConnection

import joblib
import pandas as pd
import pytest

import config
import predict
import routing
import train_models
from feedback import api, dataset, service, settings, store


@pytest.fixture(scope="module")
def router(tmp_path_factory):
    rows = [
        ("pothole street surface broken", "Road Infrastructure"),
        ("cracked road surface damaged", "Road Infrastructure"),
        ("broken pavement street defect", "Road Infrastructure"),
        ("road surface cave in street", "Road Infrastructure"),
        ("street light out dark lamp", "Street Lighting & Signals"),
        ("lamp post not working light", "Street Lighting & Signals"),
        ("traffic signal broken light", "Street Lighting & Signals"),
        ("street lamp flickering light out", "Street Lighting & Signals"),
        ("garbage not collected bins waste", "Waste & Sanitation"),
        ("trash overflowing bins waste", "Waste & Sanitation"),
        ("missed collection garbage waste", "Waste & Sanitation"),
        ("rubbish dumped illegally waste bins", "Waste & Sanitation"),
        ("water leak pipe burst", "Water & Sewer"),
        ("sewer backup drain blocked water", "Water & Sewer"),
        ("water main leaking pipe", "Water & Sewer"),
        ("drain overflowing sewer water", "Water & Sewer"),
    ]
    frame = pd.DataFrame(rows, columns=["complaint_text", "category"])
    pipeline = train_models.make_pipeline(train_models.build_models()["logistic_regression"])
    pipeline.fit(frame["complaint_text"], frame["category"])
    directory = tmp_path_factory.mktemp("model")
    model_path, metadata_path = directory / "complaint_pipeline.joblib", directory / "model_metadata.json"
    joblib.dump(pipeline, model_path)
    metadata_path.write_text(json.dumps({"selected_model": "logistic_regression", "confidence_type": "probability",
                                         "low_confidence_threshold": 0.45, "created_at_utc": "2026-01-01T00:00:00+00:00"}), encoding="utf-8")
    return predict.ComplaintRouter(model_path=model_path, metadata_path=metadata_path)


@pytest.fixture
def svc(router, tmp_path):
    feedback_store = store.FeedbackStore(tmp_path / "feedback.sqlite")
    yield service.ComplaintService(router=router, store=feedback_store)
    feedback_store.close()      # no unclosed sqlite connection is left for the garbage collector


class TestComplaintAndPrediction:
    def test_complaint_is_stored_exactly_as_typed(self, svc):
        text = "  Garbage has NOT been collected from our building for three days!!  "
        rec = svc.submit(text, channel="mobile", structured={"location_type": "Residential Building"})
        assert rec["complaint"]["raw_text"] == text
        assert rec["complaint"]["channel"] == "mobile"
        assert rec["complaint"]["structured"] == {"location_type": "Residential Building"}
        assert rec["complaint"]["submitted_at_utc"]

    def test_prediction_record_matches_the_router_and_model_identity(self, svc, router):
        text = "there is a large pothole on the main road"
        rec = svc.submit(text)
        p = rec["prediction"]
        expected = router.predict(text)
        assert p["predicted_category"] == expected["predicted_category"]
        assert p["confidence"] == pytest.approx(expected["confidence"])
        assert p["confidence_type"] == expected["confidence_type"] == "probability"
        assert p["needs_manual_review"] == expected["needs_manual_review"]
        assert p["predicted_department"] == expected["assigned_department"]
        assert p["normalized_text"] == expected["normalized_text"]
        assert p["threshold_used"] == router.threshold == 0.45
        assert p["model_version"] == "logistic_regression@2026-01-01T00:00:00+00:00"
        assert p["model_artifact_sha256"] == hashlib.sha256(router.model_path.read_bytes()).hexdigest()
        assert p["model_input_text"] == text and p["latency_ms"] >= 0

    def test_empty_text_is_rejected_before_reaching_the_model(self, svc):
        with pytest.raises(ValueError):
            svc.submit("   ")
        with pytest.raises(ValueError):
            svc.submit("ok text", channel="carrier-pigeon")


class TestDecisions:
    def test_confirmed_stores_the_predicted_category_and_department(self, svc):
        rec = svc.submit("water leak pipe burst")
        rec = svc.review(rec["complaint"]["complaint_id"], "confirmed", reviewer_id="r1")
        rv, p = rec["latest_review"], rec["prediction"]
        assert rv["decision"] == "confirmed"
        assert rv["final_category"] == p["predicted_category"]
        assert rv["final_department"] == p["predicted_department"] == routing.route(p["predicted_category"])
        assert rv["override"] is False and rv["category_changed"] is False

    def test_corrected_category_routes_through_the_existing_table(self, svc):
        rec = svc.submit("water leak pipe burst")
        p = rec["prediction"]
        other = next(c for c in routing.known_categories() if c != p["predicted_category"])
        rec = svc.review(rec["complaint"]["complaint_id"], "corrected", reviewer_id="r2", final_category=other, correction_note="wrong")
        rv = rec["latest_review"]
        assert rv["decision"] == "corrected" and rv["final_category"] == other
        assert rv["final_department"] == routing.CATEGORY_TO_DEPARTMENT[other] == routing.route(other)
        assert rv["category_changed"] is True and rv["override"] is True
        assert rv["correction_note"] == "wrong"

    def test_prediction_is_preserved_after_correction(self, svc):
        rec = svc.submit("trash overflowing bins waste")
        before = dict(rec["prediction"])
        other = next(c for c in routing.known_categories() if c != before["predicted_category"])
        rec = svc.review(rec["complaint"]["complaint_id"], "corrected", reviewer_id="r3", final_category=other)
        after = rec["prediction"]
        assert after == before                                  # every field, byte for byte
        assert rec["predictions"] == [before]                   # and nothing was appended or overwritten
        assert rec["latest_review"]["final_category"] != after["predicted_category"]

    def test_prediction_rows_cannot_be_updated_or_deleted(self, svc):
        rec = svc.submit("pothole street surface broken")
        pid = rec["prediction"]["prediction_id"]
        with pytest.raises(sqlite3.IntegrityError, match="immutable"):
            svc.store.conn.execute("UPDATE predictions SET predicted_category = 'x' WHERE prediction_id = ?", (pid,))
        with pytest.raises(sqlite3.IntegrityError, match="immutable"):
            svc.store.conn.execute("DELETE FROM predictions WHERE prediction_id = ?", (pid,))

    def test_referred_stores_no_category_and_the_fallback_department(self, svc):
        rec = svc.submit("asdfgh qwerty zxcvb")
        rec = svc.review(rec["complaint"]["complaint_id"], "referred", reviewer_id="r4", correction_note="not a complaint")
        rv = rec["latest_review"]
        assert rv["decision"] == "referred" and rv["final_category"] is None
        assert rv["final_department"] == routing.FALLBACK_DEPARTMENT == "Needs Manual Review"
        assert rv["override"] is True                             # the department changed to the fallback

    def test_invalid_decisions_are_rejected(self, svc):
        rec = svc.submit("street light out dark lamp")
        cid, p = rec["complaint"]["complaint_id"], rec["prediction"]
        with pytest.raises(ValueError):
            svc.review(cid, "corrected", reviewer_id="r", final_category=p["predicted_category"])   # same as prediction
        with pytest.raises(ValueError):
            svc.review(cid, "corrected", reviewer_id="r", final_category="Not A Category")
        with pytest.raises(ValueError):
            svc.review(cid, "referred", reviewer_id="r", final_category="Road Infrastructure")
        with pytest.raises(ValueError):
            svc.review(cid, "approved", reviewer_id="r")
        with pytest.raises(ValueError):
            svc.review(cid, "confirmed", reviewer_id="")

    def test_second_review_is_appended_and_decisions_are_immutable(self, svc):
        rec = svc.submit("sewer backup drain blocked water")
        cid = rec["complaint"]["complaint_id"]
        svc.review(cid, "confirmed", reviewer_id="r1")
        other = next(c for c in routing.known_categories() if c != rec["prediction"]["predicted_category"])
        rec = svc.review(cid, "corrected", reviewer_id="r2", final_category=other, label_quality="double_review")
        assert [r["decision"] for r in rec["reviews"]] == ["confirmed", "corrected"]
        assert rec["latest_review"]["decision"] == "corrected"
        first = rec["reviews"][0]["review_id"]
        with pytest.raises(sqlite3.IntegrityError, match="immutable"):
            svc.store.conn.execute("UPDATE reviews SET decision = 'referred' WHERE review_id = ?", (first,))
        with pytest.raises(sqlite3.IntegrityError, match="append-only"):
            svc.store.conn.execute("DELETE FROM reviews WHERE review_id = ?", (first,))
        # data-quality fields remain editable
        svc.store.set_label_quality(first, "adjudicated")
        svc.store.exclude_review(first, "superseded by second review")
        updated = svc.store.reviews(cid)[0]
        assert updated["label_quality"] == "adjudicated" and updated["excluded"] is True


class TestBlindLabelling:
    def test_blind_assignment_withholds_the_suggestion_and_records_it(self, svc):
        rec = svc.submit("garbage not collected bins waste")
        cid = rec["complaint"]["complaint_id"]
        svc.store.assign_blind(cid, assigned_by="lead")
        hidden = svc.record(cid, reveal_prediction=False)
        assert hidden["blind"] is True and hidden["prediction_withheld"] is True and hidden["prediction"] is None
        rec = svc.review(cid, "confirmed", reviewer_id="r5")
        assert rec["latest_review"]["suggestion_shown"] is False
        assert rec["prediction"] is not None                      # revealed once decided
        assert rec["prediction_withheld"] is False

    def test_reviewer_who_revealed_the_suggestion_is_recorded_as_having_seen_it(self, svc):
        rec = svc.submit("trash overflowing bins waste")
        cid = rec["complaint"]["complaint_id"]
        svc.store.assign_blind(cid, assigned_by="lead")
        shown = svc.record(cid, reveal_prediction=True, revealed_by="lead")
        assert shown["prediction"] is not None and svc.store.has_revealed(cid, "lead")
        rec = svc.review(cid, "confirmed", reviewer_id="lead")
        assert rec["latest_review"]["suggestion_shown"] is True

    def test_a_reveal_by_someone_else_keeps_the_label_blind(self, svc):
        rec = svc.submit("missed collection garbage waste")
        cid = rec["complaint"]["complaint_id"]
        svc.store.assign_blind(cid, assigned_by="lead")
        svc.record(cid, reveal_prediction=True, revealed_by="lead")
        rec = svc.review(cid, "confirmed", reviewer_id="r5")
        assert rec["latest_review"]["suggestion_shown"] is False

    def test_stats_count_blind_labels_apart_from_decisions_with_the_suggestion_shown(self, svc):
        def submitted(text, blind):
            rec = svc.submit(text)
            if blind:
                svc.store.assign_blind(rec["complaint"]["complaint_id"], assigned_by="lead")
            return rec["complaint"]["complaint_id"], rec["prediction"]["predicted_category"]

        def other_than(category):
            return next(c for c in routing.known_categories() if c != category)

        cid, _ = submitted("garbage not collected bins waste", blind=True)
        svc.review(cid, "confirmed", reviewer_id="r1")                                     # blind, matched
        cid, predicted = submitted("water leak pipe burst", blind=True)
        svc.review(cid, "corrected", reviewer_id="r1", final_category=other_than(predicted))   # blind, differed
        cid, _ = submitted("asdfgh qwerty", blind=True)
        svc.review(cid, "referred", reviewer_id="r1")                                      # blind, referred
        cid, _ = submitted("street light out dark lamp", blind=False)
        svc.review(cid, "confirmed", reviewer_id="r1")
        cid, predicted = submitted("pothole street surface broken", blind=False)
        svc.review(cid, "corrected", reviewer_id="r1", final_category=other_than(predicted))
        cid, _ = submitted("lamp post not working light", blind=False)
        svc.review(cid, "referred", reviewer_id="r1")
        cid, predicted = submitted("trash overflowing bins waste", blind=True)          # blind first, then a visible review
        assert svc.review(cid, "confirmed", reviewer_id="r1")["latest_review"]["suggestion_shown"] is False
        assert svc.review(cid, "corrected", reviewer_id="r2", final_category=other_than(predicted))["latest_review"]["suggestion_shown"] is True

        stats = svc.store.stats()
        assert stats["blind_labels"] == {"matched": 1, "differed": 1, "referred": 1}
        assert stats["with_suggestion_shown"] == {"confirmed": 1, "corrected": 2, "referred": 1}
        assert stats["decisions"] == {"confirmed": 2, "corrected": 3, "referred": 2}                  # unchanged meaning
        assert stats["reviewed"] == 7

    def test_a_reveal_must_say_who_saw_it_and_is_append_only(self, svc):
        rec = svc.submit("rubbish dumped illegally waste bins")
        cid = rec["complaint"]["complaint_id"]
        svc.store.assign_blind(cid, assigned_by="lead")
        with pytest.raises(ValueError, match="revealed_by is required"):
            svc.record(cid, reveal_prediction=True)
        svc.record(cid, reveal_prediction=True, revealed_by="lead")
        with pytest.raises(sqlite3.IntegrityError, match="reveals are append-only"):
            svc.store.conn.execute("DELETE FROM prediction_reveals WHERE complaint_id = ?", (cid,))
        svc.review(cid, "referred", reviewer_id="r5")
        svc.record(cid, reveal_prediction=True)                    # nothing withheld any more: no reveal to record
        assert svc.store.conn.execute("SELECT COUNT(*) FROM prediction_reveals WHERE complaint_id = ?", (cid,)).fetchone()[0] == 1


class TestExport:
    def test_export_is_versioned_labelled_and_duplicate_grouped(self, svc, tmp_path):
        a = svc.submit("garbage not collected bins waste"); svc.review(a["complaint"]["complaint_id"], "confirmed", reviewer_id="r")
        b = svc.submit("Garbage not collected, bins, waste"); svc.review(b["complaint"]["complaint_id"], "confirmed", reviewer_id="r")   # same normalised text
        c = svc.submit("water leak pipe burst"); svc.review(c["complaint"]["complaint_id"], "confirmed", reviewer_id="r")
        d = svc.submit("asdfgh qwerty zxcvb"); svc.review(d["complaint"]["complaint_id"], "referred", reviewer_id="r")
        e = svc.submit("street light out dark lamp")                                    # pending: not exported
        f = svc.submit("pothole street surface broken"); rid = svc.review(f["complaint"]["complaint_id"], "confirmed", reviewer_id="r")["latest_review"]["review_id"]
        svc.store.exclude_review(rid, "test data")
        manifest = dataset.export_dataset(svc.store, "unit test", exports_dir=tmp_path / "exports")
        frame = pd.read_csv(manifest["file"])
        assert manifest["version_id"] == "v001" and manifest["records"] == 3 and len(frame) == 3
        assert manifest["referred_not_exported"] == 1
        assert set(frame["decision"]) == {"confirmed"} and frame["final_category"].notna().all()
        assert manifest["duplicate_groups"] == 2 and manifest["rows_in_duplicate_groups"] == 2
        groups = frame.set_index("complaint_id")["duplicate_group"]
        assert groups[a["complaint"]["complaint_id"]] == groups[b["complaint"]["complaint_id"]] != groups[c["complaint"]["complaint_id"]]
        with open(manifest["file"], "rb") as exported:
            assert manifest["sha256"] == hashlib.sha256(exported.read()).hexdigest()
        assert {"predicted_category", "final_category", "model_version", "threshold_used", "confidence", "reviewer_id"} <= set(frame.columns)
        second = dataset.export_dataset(svc.store, "again", exports_dir=tmp_path / "exports")
        assert second["version_id"] == "v002" and [v["version_id"] for v in svc.store.dataset_versions()] == ["v001", "v002"]

    def test_near_duplicates_share_a_group(self):
        groups = dataset.duplicate_groups(["garbage not collected bins waste", "garbage not collected bins waste today",
                                           "water leak pipe burst", ""])
        assert groups[0] == groups[1] and groups[2] != groups[0] and groups[3] != groups[0]


class TestNoRetraining:
    def test_feedback_package_contains_no_training_code(self):
        import re
        for module in (store, service, dataset, api, settings):
            source = inspect.getsource(module)
            # no import of the training or finalisation modules (docstrings may mention them)
            assert not re.search(r"^\s*(import|from)\s+(train_models|finalize_model)\b", source, re.M), module.__name__
            assert ".fit(" not in source and "CalibratedClassifierCV" not in source, module.__name__
            assert "joblib.dump" not in source, module.__name__

    def test_reviews_do_not_change_the_model_artifact(self, svc, router):
        before = hashlib.sha256(router.model_path.read_bytes()).hexdigest()
        for text in ("water leak pipe burst", "trash overflowing bins waste", "junk zzz"):
            rec = svc.submit(text)
            svc.review(rec["complaint"]["complaint_id"], "referred", reviewer_id="r")
        assert hashlib.sha256(router.model_path.read_bytes()).hexdigest() == before
        assert svc.health()["retraining"] == "not performed by this service"


class TestRoutingUnchanged:
    def test_every_category_still_routes_to_the_table_entry(self, svc):
        for entry in svc.categories():
            assert entry["department"] == routing.CATEGORY_TO_DEPARTMENT[entry["category"]]
        assert len(svc.categories()) == 10 and routing.route(None) == routing.FALLBACK_DEPARTMENT


class TestApi:
    @pytest.fixture
    def base(self, svc):
        server = api.make_server(svc, host="127.0.0.1", port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        yield server.server_address
        server.shutdown(); server.server_close()

    def _call(self, base, method, path, body=None):
        conn = HTTPConnection(*base, timeout=10)
        payload = json.dumps(body).encode() if body is not None else None
        conn.request(method, path, body=payload, headers={"Content-Type": "application/json"})
        res = conn.getresponse(); data = res.read(); content_type = res.getheader("Content-Type", ""); conn.close()
        if "application/json" in content_type and data:
            return res.status, json.loads(data)
        return res.status, data.decode("utf-8", errors="replace")

    def test_full_flow_over_http(self, base):
        status, health = self._call(base, "GET", "/api/health")
        assert status == 200 and health["threshold_used"] == 0.45 and health["model_version"].startswith("logistic_regression@")
        status, cats = self._call(base, "GET", "/api/categories")
        assert status == 200 and len(cats) == 10
        status, rec = self._call(base, "POST", "/api/complaints", {"text": "water leak pipe burst", "channel": "web"})
        assert status == 201 and rec["prediction"]["predicted_category"] and rec["status"] == "pending"
        cid = rec["complaint"]["complaint_id"]
        status, queue = self._call(base, "GET", "/api/complaints?status=pending")
        assert status == 200 and any(r["complaint"]["complaint_id"] == cid for r in queue)
        other = next(c["category"] for c in cats if c["category"] != rec["prediction"]["predicted_category"])
        status, reviewed = self._call(base, "POST", f"/api/complaints/{cid}/review",
                                      {"decision": "corrected", "reviewer_id": "r9", "final_category": other, "correction_note": "http"})
        assert status == 201 and reviewed["latest_review"]["final_category"] == other
        assert reviewed["latest_review"]["final_department"] == routing.route(other)
        assert reviewed["prediction"]["predicted_category"] == rec["prediction"]["predicted_category"]
        status, err = self._call(base, "POST", f"/api/complaints/{cid}/review", {"decision": "nope", "reviewer_id": "r"})
        assert status == 400 and "decision" in err["error"]
        status, _ = self._call(base, "GET", "/api/complaints/does-not-exist")
        assert status == 404
        status, stats = self._call(base, "GET", "/api/stats")
        assert status == 200 and stats["decisions"]["corrected"] == 1
        status, page = self._call(base, "GET", "/")
        assert status == 200 and "<title>Complaint Review</title>" in page

    def test_blind_flow_over_http(self, base):
        _, rec = self._call(base, "POST", "/api/complaints", {"text": "sewer backup drain blocked water"})
        cid = rec["complaint"]["complaint_id"]
        status, blind = self._call(base, "POST", f"/api/complaints/{cid}/blind", {"assigned_by": "lead"})
        assert status == 201 and blind["prediction_withheld"] is True and blind["prediction"] is None
        _, decided = self._call(base, "POST", f"/api/complaints/{cid}/review", {"decision": "confirmed", "reviewer_id": "r"})
        assert decided["latest_review"]["suggestion_shown"] is False and decided["prediction"] is not None

    def test_reveal_over_http_records_who_saw_the_suggestion(self, base):
        _, rec = self._call(base, "POST", "/api/complaints", {"text": "water main leaking pipe"})
        cid = rec["complaint"]["complaint_id"]
        self._call(base, "POST", f"/api/complaints/{cid}/blind", {"assigned_by": "lead"})
        status, err = self._call(base, "GET", f"/api/complaints/{cid}?reveal=1")
        assert status == 400 and "revealed_by" in err["error"]
        status, shown = self._call(base, "GET", f"/api/complaints/{cid}?reveal=1&revealed_by=lead")
        assert status == 200 and shown["prediction"] is not None
        _, decided = self._call(base, "POST", f"/api/complaints/{cid}/review", {"decision": "confirmed", "reviewer_id": "lead"})
        assert decided["latest_review"]["suggestion_shown"] is True
