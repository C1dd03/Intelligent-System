"""Standard-library HTTP JSON API and static review page for feedback capture.

No framework dependency, so requirements.txt is unchanged. Intended for a
local prototype: it binds to 127.0.0.1 by default and has NO authentication;
putting it on a network requires an authenticating front (a decision for the
web/mobile system, not this module).

Endpoints
---------
    GET  /                                  review page (static/review.html)
    GET  /api/health                        model identity, threshold, database path
    GET  /api/categories                    [{category, department}] from the routing table
    GET  /api/stats
    GET  /api/complaints?status=pending|reviewed|all&limit=N
    POST /api/complaints                    {text, channel?, structured?, pii_flag?} -> record (201)
    GET  /api/complaints/{id}               record; prediction withheld while blind-assigned and unreviewed
                                            (?reveal=1&revealed_by=<who> shows it and records who saw it)
    POST /api/complaints/{id}/review        {decision, reviewer_id, final_category?, correction_note?, label_quality?}
    POST /api/complaints/{id}/blind         {assigned_by} -> assign for blind labelling
    POST /api/datasets/export               {description?, min_label_quality?, blind_only?} -> manifest
    GET  /api/datasets                      recorded dataset versions

Usage
-----
    python src/feedback/api.py [--host 127.0.0.1] [--port 8765] [--db path]
"""

from __future__ import annotations

import argparse
import json
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

if __name__ == "__main__":  # allow `python src/feedback/api.py`
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from feedback import settings
from feedback.dataset import export_dataset
from feedback.service import ComplaintService


def make_handler(service: ComplaintService):
    class Handler(BaseHTTPRequestHandler):
        server_version = "ComplaintFeedback/1.0"

        # ------------------------------------------------------------ helpers
        def _json(self, payload, status: int = HTTPStatus.OK) -> None:
            body = json.dumps(payload, default=str).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status: int, message: str) -> None:
            self._json({"error": message}, status)

        def _body(self) -> dict:
            length = int(self.headers.get("Content-Length") or 0)
            if not length:
                return {}
            raw = self.rfile.read(length)
            try:
                data = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                raise ValueError("request body must be JSON")
            if not isinstance(data, dict):
                raise ValueError("request body must be a JSON object")
            return data

        def log_message(self, fmt, *args):  # quiet by default; the server prints one line per request otherwise
            if getattr(self.server, "verbose", False):
                super().log_message(fmt, *args)

        # ------------------------------------------------------------- routes
        def do_GET(self):
            url = urlparse(self.path)
            parts = [p for p in url.path.split("/") if p]
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            try:
                if not parts:
                    return self._static("review.html")
                if parts == ["api", "health"]:
                    return self._json(service.health())
                if parts == ["api", "categories"]:
                    return self._json(service.categories())
                if parts == ["api", "stats"]:
                    return self._json(service.store.stats())
                if parts == ["api", "datasets"]:
                    return self._json(service.store.dataset_versions())
                if parts == ["api", "complaints"]:
                    status = query.get("status", "pending")
                    limit = min(int(query.get("limit", 50)), 500)
                    return self._json(service.store.list_complaints(status, limit))
                if len(parts) == 3 and parts[:2] == ["api", "complaints"]:
                    record = service.record(parts[2], reveal_prediction=query.get("reveal") == "1",
                                            revealed_by=query.get("revealed_by"))
                    return self._json(record) if record else self._error(HTTPStatus.NOT_FOUND, "unknown complaint")
                return self._error(HTTPStatus.NOT_FOUND, "no such route")
            except ValueError as exc:
                return self._error(HTTPStatus.BAD_REQUEST, str(exc))

        def do_POST(self):
            url = urlparse(self.path)
            parts = [p for p in url.path.split("/") if p]
            try:
                data = self._body()
                if parts == ["api", "complaints"]:
                    record = service.submit(
                        raw_text=data.get("text", ""), channel=data.get("channel", "web"),
                        structured=data.get("structured"), pii_flag=bool(data.get("pii_flag", False)))
                    return self._json(record, HTTPStatus.CREATED)
                if len(parts) == 4 and parts[:2] == ["api", "complaints"] and parts[3] == "review":
                    if service.record(parts[2]) is None:
                        return self._error(HTTPStatus.NOT_FOUND, "unknown complaint")
                    record = service.review(
                        parts[2], decision=data.get("decision", ""), reviewer_id=data.get("reviewer_id", ""),
                        final_category=data.get("final_category"), correction_note=data.get("correction_note"),
                        label_quality=data.get("label_quality", "single_review"))
                    return self._json(record, HTTPStatus.CREATED)
                if len(parts) == 4 and parts[:2] == ["api", "complaints"] and parts[3] == "blind":
                    service.store.assign_blind(parts[2], data.get("assigned_by", "unknown"))
                    return self._json(service.record(parts[2]), HTTPStatus.CREATED)
                if parts == ["api", "datasets", "export"]:
                    manifest = export_dataset(service.store, data.get("description", ""),
                                              min_label_quality=data.get("min_label_quality", "single_review"),
                                              blind_only=bool(data.get("blind_only", False)))
                    return self._json(manifest, HTTPStatus.CREATED)
                return self._error(HTTPStatus.NOT_FOUND, "no such route")
            except ValueError as exc:
                return self._error(HTTPStatus.BAD_REQUEST, str(exc))

        def _static(self, name: str) -> None:
            path = settings.STATIC_DIR / name
            if not path.exists():
                return self._error(HTTPStatus.NOT_FOUND, "page not found")
            body = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return Handler


def make_server(service: ComplaintService, host: str = settings.HOST, port: int = settings.PORT,
                verbose: bool = False) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((host, port), make_handler(service))
    server.verbose = verbose
    return server


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=settings.HOST)
    parser.add_argument("--port", type=int, default=settings.PORT)
    parser.add_argument("--db", default=str(settings.DB_PATH))
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    from feedback.store import FeedbackStore
    service = ComplaintService(store=FeedbackStore(args.db))
    server = make_server(service, args.host, args.port, args.verbose)
    identity = service.model_identity
    print(f"Feedback capture on http://{args.host}:{args.port}/  model {identity['model_version']}  "
          f"threshold {identity['threshold_used']}  db {args.db}", flush=True)
    print("No authentication: keep this on localhost or behind an authenticating front.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
