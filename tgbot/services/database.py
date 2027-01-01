import json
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
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_history (
                id      INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                role    TEXT NOT NULL,
                content TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tool_logs (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id    INTEGER NOT NULL,
                user_id    INTEGER NOT NULL,
                tool       TEXT NOT NULL,
                arguments  TEXT NOT NULL,
                result     TEXT NOT NULL,
                success    INTEGER NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS digest_prefs (
                chat_id INTEGER PRIMARY KEY,
                cities  TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS gh_watches (
                chat_id  INTEGER NOT NULL,
                repo     TEXT NOT NULL,
                last_key TEXT NOT NULL,
                PRIMARY KEY (chat_id, repo)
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


# ---- AI 连续对话历史 ----


def append_history(chat_id: int, user_id: int, role: str, content: str) -> None:
    with _connect() as conn:
        conn.execute(
            "INSERT INTO chat_history (chat_id, user_id, role, content) VALUES (?, ?, ?, ?)",
            (chat_id, user_id, role, content),
        )


def get_history_messages(chat_id: int, user_id: int, limit: int) -> list[dict]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT role, content FROM (
                SELECT * FROM chat_history WHERE chat_id = ? AND user_id = ?
                ORDER BY id DESC LIMIT ?
            ) ORDER BY id ASC
            """,
            (chat_id, user_id, limit),
        ).fetchall()
    return [{"role": row["role"], "content": row["content"]} for row in rows]


def clear_history(chat_id: int, user_id: int) -> None:
    with _connect() as conn:
        conn.execute(
            "DELETE FROM chat_history WHERE chat_id = ? AND user_id = ?",
            (chat_id, user_id),
        )


# ---- AI 工具调用审计 ----


def log_tool_call(
    chat_id: int,
    user_id: int,
    tool: str,
    arguments: str,
    result: str,
    success: bool,
) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO tool_logs (chat_id, user_id, tool, arguments, result, success, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                chat_id,
                user_id,
                tool,
                arguments[:500],
                result[:500],
                int(success),
                datetime.now().astimezone().isoformat(timespec="seconds"),
            ),
        )


def tool_stats() -> list[sqlite3.Row]:
    """按工具聚合：调用总数与成功数，按调用量降序。"""
    with _connect() as conn:
        return conn.execute(
            """
            SELECT tool, COUNT(*) AS total, SUM(success) AS ok
            FROM tool_logs GROUP BY tool ORDER BY total DESC
            """
        ).fetchall()


# ---- AI 早报订阅 ----


def set_digest_cities(chat_id: int, cities: list[str]) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO digest_prefs (chat_id, cities) VALUES (?, ?)
            ON CONFLICT(chat_id) DO UPDATE SET cities = excluded.cities
            """,
            (chat_id, json.dumps(cities, ensure_ascii=False)),
        )


def get_digest_cities(chat_id: int) -> list[str]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT cities FROM digest_prefs WHERE chat_id = ?", (chat_id,)
        ).fetchone()
    return json.loads(row["cities"]) if row else []


def delete_digest_prefs(chat_id: int) -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM digest_prefs WHERE chat_id = ?", (chat_id,))


def all_digest_prefs() -> list[tuple[int, list[str]]]:
    with _connect() as conn:
        rows = conn.execute("SELECT chat_id, cities FROM digest_prefs").fetchall()
    return [(row["chat_id"], json.loads(row["cities"])) for row in rows]


# ---- GitHub 仓库动态订阅 ----


def add_gh_watch(chat_id: int, repo: str, last_key: str) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO gh_watches (chat_id, repo, last_key) VALUES (?, ?, ?)
            ON CONFLICT(chat_id, repo) DO UPDATE SET last_key = excluded.last_key
            """,
            (chat_id, repo, last_key),
        )


def remove_gh_watch(chat_id: int, repo: str) -> bool:
    with _connect() as conn:
        cur = conn.execute(
            "DELETE FROM gh_watches WHERE chat_id = ? AND repo = ?", (chat_id, repo)
        )
        return cur.rowcount > 0


def list_gh_watches(chat_id: int) -> list[sqlite3.Row]:
    with _connect() as conn:
        return conn.execute(
            "SELECT repo, last_key FROM gh_watches WHERE chat_id = ? ORDER BY repo",
            (chat_id,),
        ).fetchall()


def all_gh_watches() -> list[sqlite3.Row]:
    with _connect() as conn:
        return conn.execute(
            "SELECT chat_id, repo, last_key FROM gh_watches ORDER BY repo"
        ).fetchall()


def update_gh_watch_last_key(chat_id: int, repo: str, last_key: str) -> None:
    with _connect() as conn:
        conn.execute(
            "UPDATE gh_watches SET last_key = ? WHERE chat_id = ? AND repo = ?",
            (last_key, chat_id, repo),
        )
