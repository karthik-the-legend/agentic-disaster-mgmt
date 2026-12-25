"""
tools/database.py — durable storage (SQLite, standard library).

Everything used to live in process memory, so a restart lost every analysed
incident and every human approval. Three tables:
  feed      latest version of each live-feed incident
  packages  the AlertPackage produced for an analysed incident
  audit     append-only record of who did what
"""

import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

from config.constants import ADMS_DB_PATH

_SCHEMA = """
CREATE TABLE IF NOT EXISTS feed (
    id TEXT PRIMARY KEY, body TEXT NOT NULL, last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS packages (
    incident_id TEXT PRIMARY KEY, body TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL,
    action TEXT NOT NULL, incident_id TEXT, detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_incident ON audit(incident_id);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _encode(value):
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


class Database:
    def __init__(self, path: str = ADMS_DB_PATH):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.executescript(_SCHEMA)

    # ── packages ──
    def save_package(self, incident_id: str, package: dict) -> None:
        body = json.dumps({k: v for k, v in package.items() if k != "map_html"}, default=_encode)
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT INTO packages VALUES (?,?,?) ON CONFLICT(incident_id) "
                "DO UPDATE SET body=excluded.body, updated=excluded.updated",
                (incident_id, body, _now()),
            )

    def load_packages(self, limit: int = 500) -> dict[str, dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT incident_id, body FROM packages ORDER BY updated DESC LIMIT ?", (limit,)
            ).fetchall()
        return {i: json.loads(b) for i, b in rows}

    # ── feed ──
    def replace_feed(self, incidents: list, seen: dict[str, str | None]) -> None:
        """
        Store the current feed so the app has content straight after a restart.
        `seen` is when each source last answered, not when this was written.
        """
        rows = [(i.id, i.model_dump_json(), seen.get(i.source) or _now()) for i in incidents]
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM feed")
            self._conn.executemany("INSERT OR REPLACE INTO feed VALUES (?,?,?)", rows)

    def load_feed(self) -> list[tuple[dict, str]]:
        with self._lock:
            rows = self._conn.execute("SELECT body, last_seen FROM feed").fetchall()
        return [(json.loads(b), seen) for b, seen in rows]

    # ── audit ──
    def record(self, actor: str, action: str, incident_id: str | None = None, detail: str = "") -> None:
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT INTO audit (at, actor, action, incident_id, detail) VALUES (?,?,?,?,?)",
                (_now(), actor, action, incident_id, detail),
            )

    def audit(self, limit: int = 100, incident_id: str | None = None) -> list[dict]:
        where, args = ("WHERE incident_id=? ", [incident_id]) if incident_id else ("", [])
        with self._lock:
            rows = self._conn.execute(
                f"SELECT id, at, actor, action, incident_id, detail FROM audit {where}"
                "ORDER BY id DESC LIMIT ?",
                (*args, limit),
            ).fetchall()
        return [dict(zip(("id", "at", "actor", "action", "incident_id", "detail"), r)) for r in rows]


class PackageCache(dict):
    """Dict of incident_id -> package that writes each assignment through to SQLite."""

    def __init__(self, db: Database):
        super().__init__(db.load_packages())
        self._db = db

    def __setitem__(self, incident_id: str, package: dict) -> None:
        super().__setitem__(incident_id, package)
        self._db.save_package(incident_id, package)
