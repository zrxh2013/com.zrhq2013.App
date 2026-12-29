import sqlite3
from datetime import datetime
from pathlib import Path

DB_PATH = Path("data/bot.db")


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reminders (
                id      INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                text    TEXT NOT NULL,
                run_at  TEXT NOT NULL
            )
            """
        )


def add_reminder(chat_id: int, text: str, run_at: datetime) -> int:
    with _connect() as conn:
        cur = conn.execute(
            "INSERT INTO reminders (chat_id, text, run_at) VALUES (?, ?, ?)",
            (chat_id, text, run_at.isoformat()),
        )
        return int(cur.lastrowid)


def all_reminders() -> list[sqlite3.Row]:
    with _connect() as conn:
        return conn.execute("SELECT * FROM reminders ORDER BY run_at").fetchall()


def list_reminders(chat_id: int) -> list[sqlite3.Row]:
    with _connect() as conn:
        return conn.execute(
            "SELECT * FROM reminders WHERE chat_id = ? ORDER BY run_at", (chat_id,)
        ).fetchall()


def delete_reminder_by_id(reminder_id: int) -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM reminders WHERE id = ?", (reminder_id,))
