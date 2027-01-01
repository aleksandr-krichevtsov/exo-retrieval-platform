"""Persistent state of the assistant in SQLite (DATA_DIR/assistant.sqlite): sessions with their messages, running summaries of long
conversations, user profiles (settings and notes the user asked to keep), feedback, daily token usage and anonymous analytics counters.

Every query that touches a user's data has `user_id` in its WHERE clause: a session of another user is "not found", never "forbidden".
The transcript is the record of requests and responses; the log carries only metadata (see docs/ai-assistant/README.md, Logging).
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from typing import Any, Dict, List, Optional

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', summary_upto INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id, updated_at);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, id);
CREATE TABLE IF NOT EXISTS profiles (user_id TEXT PRIMARY KEY, settings TEXT NOT NULL DEFAULT '{}', facts TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS feedback (message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating IN (-1, 1)),
  comment TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, PRIMARY KEY (message_id, user_id));
CREATE TABLE IF NOT EXISTS usage (user_id TEXT NOT NULL, day TEXT NOT NULL, tokens INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day));
CREATE TABLE IF NOT EXISTS analytics (day TEXT NOT NULL, intent TEXT NOT NULL, topic TEXT NOT NULL, outcome TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
  latency_ms_total INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, intent, topic, outcome));
"""
SETTING_VALUES = {"formality": ("formal", "neutral", "casual"), "length": ("short", "medium", "detailed"), "level": ("beginner", "intermediate", "expert")}
MAX_FACTS, MAX_FACT_CHARS = 20, 200


def now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())


class SettingsError(ValueError):
    pass


class SessionStore:
    def __init__(self, path: str):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(SCHEMA)
        self.lock = threading.RLock()

    def close(self) -> None:
        self.db.close()

    def ping(self) -> bool:
        with self.lock:
            self.db.execute("SELECT 1").fetchone()
        return True

    # -- sessions ---------------------------------------------------------------------------------------------------
    def create_session(self, user_id: str, title: str = "New conversation") -> dict:
        sid = str(uuid.uuid4())
        with self.lock:
            self.db.execute("INSERT INTO sessions (id, user_id, title, created_at, updated_at) VALUES (?,?,?,?,?)", (sid, user_id, title[:80], now(), now()))
            self.db.commit()
        return self.get_session(user_id, sid)  # type: ignore[return-value]

    def get_session(self, user_id: str, session_id: str) -> Optional[dict]:
        with self.lock:
            row = self.db.execute("SELECT * FROM sessions WHERE id=? AND user_id=?", (session_id, user_id)).fetchone()
        return dict(row) if row else None

    def list_sessions(self, user_id: str, limit: int = 30) -> List[dict]:
        with self.lock:
            rows = self.db.execute("SELECT s.id, s.title, s.created_at, s.updated_at, (SELECT COUNT(*) FROM messages m WHERE m.session_id=s.id) messages "
                                   "FROM sessions s WHERE s.user_id=? ORDER BY s.updated_at DESC, s.created_at DESC LIMIT ?", (user_id, limit)).fetchall()
        return [dict(r) for r in rows]

    def delete_session(self, user_id: str, session_id: str) -> bool:
        with self.lock:
            cur = self.db.execute("DELETE FROM sessions WHERE id=? AND user_id=?", (session_id, user_id))
            self.db.commit()
        return cur.rowcount > 0

    def add_message(self, session_id: str, role: str, content: str, meta: Optional[dict] = None) -> int:
        with self.lock:
            cur = self.db.execute("INSERT INTO messages (session_id, role, content, meta, created_at) VALUES (?,?,?,?,?)",
                                  (session_id, role, content, json.dumps(meta or {}, ensure_ascii=False), now()))
            self.db.execute("UPDATE sessions SET updated_at=? WHERE id=?", (now(), session_id))
            if role == "user":
                self.db.execute("UPDATE sessions SET title=? WHERE id=? AND title='New conversation'", (content.strip().replace("\n", " ")[:60], session_id))
            self.db.commit()
            return int(cur.lastrowid)

    def messages(self, session_id: str, after_id: int = 0) -> List[dict]:
        with self.lock:
            rows = self.db.execute("SELECT id, role, content, meta, created_at FROM messages WHERE session_id=? AND id>? ORDER BY id", (session_id, after_id)).fetchall()
        return [{"id": r["id"], "role": r["role"], "content": r["content"], "meta": json.loads(r["meta"]), "createdAt": r["created_at"]} for r in rows]

    def set_summary(self, session_id: str, summary: str, upto_message_id: int) -> None:
        with self.lock:
            self.db.execute("UPDATE sessions SET summary=?, summary_upto=? WHERE id=?", (summary, upto_message_id, session_id))
            self.db.commit()

    # -- profile ----------------------------------------------------------------------------------------------------
    def profile(self, user_id: str) -> dict:
        with self.lock:
            row = self.db.execute("SELECT settings, facts FROM profiles WHERE user_id=?", (user_id,)).fetchone()
        return {"settings": json.loads(row["settings"]), "facts": json.loads(row["facts"])} if row else {"settings": {}, "facts": []}

    def _save_profile(self, user_id: str, settings: dict, facts: list) -> None:
        with self.lock:
            self.db.execute("INSERT INTO profiles (user_id, settings, facts, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET "
                            "settings=excluded.settings, facts=excluded.facts, updated_at=excluded.updated_at",
                            (user_id, json.dumps(settings), json.dumps(facts, ensure_ascii=False), now()))
            self.db.commit()

    def set_settings(self, user_id: str, settings: Dict[str, Any]) -> dict:
        current = self.profile(user_id)
        for key, value in settings.items():
            if key not in SETTING_VALUES:
                raise SettingsError(f"unknown setting {key!r}")
            if value not in SETTING_VALUES[key]:
                raise SettingsError(f"{key} must be one of: {', '.join(SETTING_VALUES[key])}")
        current["settings"].update(settings)
        self._save_profile(user_id, current["settings"], current["facts"])
        return current

    def add_fact(self, user_id: str, fact: str) -> dict:
        fact = " ".join(fact.split())[:MAX_FACT_CHARS]
        if not fact:
            raise SettingsError("nothing to remember")
        current = self.profile(user_id)
        if fact not in current["facts"]:
            current["facts"] = (current["facts"] + [fact])[-MAX_FACTS:]
        self._save_profile(user_id, current["settings"], current["facts"])
        return current

    def remove_fact(self, user_id: str, index: int) -> dict:
        current = self.profile(user_id)
        if not 0 <= index < len(current["facts"]):
            raise SettingsError("no such note")
        del current["facts"][index]
        self._save_profile(user_id, current["settings"], current["facts"])
        return current

    def delete_user_data(self, user_id: str) -> dict:
        """Everything stored about the user: sessions (and their messages and feedback) and the profile, plus the usage counters of
        earlier days. Today's counter stays (a number, no content), otherwise deleting the data would reset the daily token limit;
        it is removed by the retention purge."""
        with self.lock:
            sessions = self.db.execute("DELETE FROM sessions WHERE user_id=?", (user_id,)).rowcount
            self.db.execute("DELETE FROM profiles WHERE user_id=?", (user_id,))
            self.db.execute("DELETE FROM feedback WHERE user_id=?", (user_id,))
            self.db.execute("DELETE FROM usage WHERE user_id=? AND day<?", (user_id, today()))
            self.db.commit()
        return {"sessionsDeleted": sessions}

    # -- feedback, usage, analytics -----------------------------------------------------------------------------------
    def add_feedback(self, user_id: str, message_id: int, rating: int, comment: str = "") -> bool:
        with self.lock:
            owned = self.db.execute("SELECT 1 FROM messages m JOIN sessions s ON s.id=m.session_id WHERE m.id=? AND s.user_id=? AND m.role='assistant'",
                                    (message_id, user_id)).fetchone()
            if not owned:
                return False
            self.db.execute("INSERT OR REPLACE INTO feedback VALUES (?,?,?,?,?)", (message_id, user_id, rating, comment[:500], now()))
            self.db.commit()
        return True

    def add_usage(self, user_id: str, tokens: int) -> None:
        with self.lock:
            self.db.execute("INSERT INTO usage (user_id, day, tokens, requests) VALUES (?,?,?,1) ON CONFLICT(user_id, day) DO UPDATE SET "
                            "tokens=tokens+excluded.tokens, requests=requests+1", (user_id, today(), tokens))
            self.db.commit()

    def tokens_today(self, user_id: str) -> int:
        with self.lock:
            row = self.db.execute("SELECT tokens FROM usage WHERE user_id=? AND day=?", (user_id, today())).fetchone()
        return int(row["tokens"]) if row else 0

    def record(self, intent: str, topic: str, outcome: str, latency_ms: int) -> None:
        with self.lock:
            self.db.execute("INSERT INTO analytics (day, intent, topic, outcome, n, latency_ms_total) VALUES (?,?,?,?,1,?) ON CONFLICT(day, intent, topic, outcome) "
                            "DO UPDATE SET n=n+1, latency_ms_total=latency_ms_total+excluded.latency_ms_total", (today(), intent, topic, outcome, latency_ms))
            self.db.commit()

    def analytics(self, days: int = 7) -> dict:
        since = time.strftime("%Y-%m-%d", time.gmtime(time.time() - days * 86400))
        with self.lock:
            rows = self.db.execute("SELECT intent, topic, outcome, SUM(n) n, SUM(latency_ms_total) ms FROM analytics WHERE day>=? GROUP BY intent, topic, outcome", (since,)).fetchall()
            fb = self.db.execute("SELECT rating, COUNT(*) n FROM feedback f WHERE created_at>=? GROUP BY rating", (since + "T00:00:00Z",)).fetchall()
        total = sum(r["n"] for r in rows)
        topics: Dict[str, int] = {}
        intents: Dict[str, int] = {}
        outcomes: Dict[str, int] = {}
        for r in rows:
            topics[r["topic"]] = topics.get(r["topic"], 0) + r["n"]
            intents[r["intent"]] = intents.get(r["intent"], 0) + r["n"]
            outcomes[r["outcome"]] = outcomes.get(r["outcome"], 0) + r["n"]
        ratings = {int(r["rating"]): r["n"] for r in fb}
        up, down = ratings.get(1, 0), ratings.get(-1, 0)
        return {"days": days, "requests": total, "meanLatencyMs": round(sum(r["ms"] for r in rows) / total) if total else None, "topics": topics, "intents": intents,
                "outcomes": outcomes, "feedback": {"up": up, "down": down, "satisfaction": round(up / (up + down), 3) if up + down else None}}

    def purge_older_than(self, days: int) -> int:
        cutoff = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - days * 86400))
        with self.lock:
            n = self.db.execute("DELETE FROM sessions WHERE updated_at<?", (cutoff,)).rowcount
            self.db.execute("DELETE FROM usage WHERE day<?", (cutoff[:10],))
            # Settings and notes that were not changed in this time and whose user has no conversation left: after the deletion
            # of an account nobody could delete them any more.
            self.db.execute("DELETE FROM profiles WHERE updated_at<? AND user_id NOT IN (SELECT user_id FROM sessions)", (cutoff,))
            self.db.commit()
        return n
