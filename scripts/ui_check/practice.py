"""A practice copy of ADMS for testing the screens. Nothing here is current.

    python scripts/ui_check/practice.py [--port 8347] [--fail plan] [--no-key] [--down gdacs] [--blank]

It runs the real server on a saved sample of public alerts, with every time moved
so that the sample looks recent. It keeps its database in a temporary folder, calls
no source, sends nothing to Groq, and stands in for the AI with fixed answers that
are labelled as practice text.
"""

import argparse
import gzip
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock

HERE = Path(__file__).resolve().parent
SAMPLE = HERE / "practice-data.json.gz"
TABLES = ("feed", "history", "checks", "messages", "packages", "audit")
STAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)")


def save_sample(db_path: str) -> None:
    con = sqlite3.connect(db_path)
    data = {t: con.execute(f"SELECT * FROM {t}").fetchall() for t in TABLES}  # noqa: S608 (fixed names)
    taken = max(row[0] for row in data["checks"])
    SAMPLE.write_bytes(gzip.compress(json.dumps({"taken": taken, "tables": data}).encode()))
    print(f"Saved {SAMPLE} ({SAMPLE.stat().st_size // 1024} KB)")


def load_sample(path: str) -> None:
    sample = json.loads(gzip.decompress(SAMPLE.read_bytes()))
    move = datetime.now(timezone.utc) - datetime.fromisoformat(sample["taken"]) - timedelta(minutes=1)

    def later(m: re.Match) -> str:
        return (datetime.fromisoformat(m.group().replace("Z", "+00:00")) + move).isoformat()

    from tools.database import Database

    Database(path)  # makes the tables
    con = sqlite3.connect(path)
    for table, rows in sample["tables"].items():
        for row in rows:
            row = [STAMP.sub(later, v) if isinstance(v, str) else v for v in row]
            con.execute(f"INSERT OR REPLACE INTO {table} VALUES ({','.join('?' * len(row))})", row)  # noqa: S608
    con.commit()
    con.close()


ANSWERS = {
    "summarizer": {"summary": "Practice text. The source reports a warning for the area named in the title.", "key_facts": ["Practice fact one", "Practice fact two"], "immediate_risk": "HIGH", "immediate_action": "Follow the instructions of the district administration"},
    "classifier": {"confidence": 0.9, "needs_human_review": False, "reasoning": "Practice answer"},
    "allocator": {"resources": [{"resource_type": t, "quantity": n, "priority": p, "deploy_radius_km": 10, "reasoning": "Practice suggestion"} for t, n, p in (("rescue_team", 2, 1), ("ambulance", 3, 1), ("medical_team", 2, 2))], "affected_radius_km": 20},
    "alert-generator": {"sms_alert": "PRACTICE. Warning in force. Follow official instructions. Helpline 1078", "social_alert": "PRACTICE. Warning in force. Follow official instructions. #DisasterAlert", "official_report": "INCIDENT OVERVIEW: Practice text.\n\nCURRENT STATUS: Not stated in the source.\n\nNEXT UPDATE: To be set by the duty officer"},
    "translator": {"sms": "अभ्यास। आधिकारिक निर्देशों का पालन करें। 1078", "social": "अभ्यास। आधिकारिक निर्देशों का पालन करें।", "english": "Practice. Follow official instructions. 1078"},
}
STEP_AGENT = {"understand": "summarizer", "plan": "allocator", "draft": "alert-generator"}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8347)
    p.add_argument("--fail", choices=STEP_AGENT, help="the AI fails in this step")
    p.add_argument("--no-key", action="store_true", help="as if no AI key were set")
    p.add_argument("--down", help="this source has stopped answering")
    p.add_argument("--blank", action="store_true", help="no source has ever answered")
    p.add_argument("--save-from", help="make the sample from this database")
    a = p.parse_args()
    if a.save_from:
        return save_sample(a.save_from)

    folder = tempfile.mkdtemp(prefix="adms-practice-")
    os.environ.update(FEED_ENABLED="0", ADMS_DB_PATH=os.path.join(folder, "practice.sqlite3"), CHROMA_DB_PATH=folder,
                      GROQ_API_KEY="" if a.no_key else "practice", ADMS_API_KEY="", RATE_LIMIT_PER_MINUTE="1000")
    sys.path.insert(0, str(HERE.parents[1]))
    import tools.incident_store as past

    empty = MagicMock()
    empty.return_value.count.return_value = 0
    empty.return_value.search_similar.return_value = []
    past.IncidentStore = empty
    if not a.blank:
        load_sample(os.environ["ADMS_DB_PATH"])

    from agents.base import BaseAgent

    def answer(self, prompt="", *_, **__):
        time.sleep(0.7)
        if a.no_key or self.name == STEP_AGENT.get(a.fail):
            raise RuntimeError("Practice failure")
        reply = dict(ANSWERS.get(self.name, ANSWERS["translator"]))
        if self.name == "classifier":
            reply["primary_type"] = next((t for t in ("avalanche", "flood", "storm", "fire", "earthquake") if t in prompt.lower()), "unknown")
        return json.dumps(reply)

    async def answer_later(self, prompt="", *_, **__):
        import asyncio

        return await asyncio.to_thread(answer, self, prompt)

    BaseAgent._call_llm, BaseAgent._call_llm_async = answer, answer_later

    import uvicorn

    import api.main as m
    import tools.geocoder as towns
    import tools.official_message as messages

    m.weather_fetcher.fetch = lambda *_, **__: None
    m.coordinator.weather_fetcher.fetch_for_incident = lambda *_, **__: None

    async def no_sources():
        return {"added": [], "removed": []}

    m.feed.refresh = no_sources
    # The tests that approve and report things run only where this answers.
    m.app.get("/practice")(lambda: {"practice": True})
    now = datetime.now(timezone.utc).isoformat()
    for key, status in m.feed.status.items():
        status.update(ok=True, last_attempt=now, last_success=now, took_s=1.0)
        if key == a.down:
            old = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
            status.update(ok=False, last_success=old, note="Not reachable (Practice)")

    if a.blank:
        m.feed.updated_at = datetime.now(timezone.utc)  # what a check in which everything failed leaves behind
        for status in m.feed.status.values():
            status.update(ok=False, last_success=None, note="Not reachable (Practice)")

    def no_message(*_, **__):
        raise ValueError("No network in the practice copy")

    messages.fetch = no_message
    towns._geocode_fn = lambda *_, **__: None
    print(f"Practice copy, not current data: http://localhost:{a.port}")
    uvicorn.run(m.app, port=a.port, log_level="warning")


if __name__ == "__main__":
    main()
