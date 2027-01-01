from datetime import datetime, timedelta, timezone

from services import database


def _init(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test.db")
    database.init_db()


def test_reminder_roundtrip(tmp_path, monkeypatch):
    _init(tmp_path, monkeypatch)
    tz = timezone(timedelta(hours=8))
    run_at = datetime.now(tz) + timedelta(minutes=5)

    rid = database.add_reminder(42, "喝水", run_at)
    rows = database.list_reminders(42)
    assert len(rows) == 1 and rows[0]["text"] == "喝水"
    assert rows[0]["id"] == rid
    assert database.all_reminders()[0]["chat_id"] == 42
    assert datetime.fromisoformat(rows[0]["run_at"]) == run_at

    database.delete_reminder_by_id(rid)
    assert database.list_reminders(42) == []
    assert database.all_reminders() == []


def test_history_roundtrip_and_window(tmp_path, monkeypatch):
    _init(tmp_path, monkeypatch)
    for i in range(30):
        database.append_history(7, 8, "user", f"u{i}")
        database.append_history(7, 8, "assistant", f"a{i}")

    msgs = database.get_history_messages(7, 8, 20)
    assert len(msgs) == 20
    assert msgs[0] == {"role": "user", "content": "u20"}
    assert msgs[-1] == {"role": "assistant", "content": "a29"}

    assert database.get_history_messages(7, 8, 1) == [
        {"role": "assistant", "content": "a29"}
    ]
    assert database.get_history_messages(9, 8, 20) == []

    database.clear_history(7, 8)
    assert database.get_history_messages(7, 8, 20) == []


def test_digest_prefs_roundtrip(tmp_path, monkeypatch):
    _init(tmp_path, monkeypatch)
    assert database.get_digest_cities(99) == []
    assert database.all_digest_prefs() == []

    database.set_digest_cities(99, ["北京", "上海"])
    assert database.get_digest_cities(99) == ["北京", "上海"]
    assert database.all_digest_prefs() == [(99, ["北京", "上海"])]

    # upsert：同 chat 重复设置覆盖
    database.set_digest_cities(99, ["东京"])
    assert database.get_digest_cities(99) == ["东京"]

    database.delete_digest_prefs(99)
    assert database.get_digest_cities(99) == []
    assert database.all_digest_prefs() == []
    # 重复删除不报错
    database.delete_digest_prefs(99)


def test_tool_logs_and_stats(tmp_path, monkeypatch):
    _init(tmp_path, monkeypatch)
    assert database.tool_stats() == []

    database.log_tool_call(1, 2, "get_weather", '{"city": "北京"}', '{"weather": "晴"}', True)
    database.log_tool_call(1, 2, "get_weather", '{"city": "上海"}', '{"error": "boom"}', False)
    database.log_tool_call(3, 4, "get_exchange_rate", "{}", '{"rate": "1 USD = 7 CNY"}', True)

    stats = {row["tool"]: (row["ok"], row["total"]) for row in database.tool_stats()}
    assert stats == {"get_weather": (1, 2), "get_exchange_rate": (1, 1)}
    # 按调用量降序
    rows = database.tool_stats()
    assert rows[0]["tool"] == "get_weather"


def test_tool_log_fields_truncated(tmp_path, monkeypatch):
    _init(tmp_path, monkeypatch)
    long_text = "x" * 2000
    database.log_tool_call(1, 2, "get_weather", long_text, long_text, True)
    from services.database import _connect

    with _connect() as conn:
        row = conn.execute("SELECT arguments, result FROM tool_logs").fetchone()
    assert len(row["arguments"]) == 500
    assert len(row["result"]) == 500


def test_gh_watches_roundtrip(tmp_path, monkeypatch):
    _init(tmp_path, monkeypatch)
    assert database.list_gh_watches(1) == []
    assert database.all_gh_watches() == []

    database.add_gh_watch(1, "a/b", "release", "release:v1")
    database.add_gh_watch(1, "c/d", "commit", "commit:abc")
    database.add_gh_watch(1, "c/d", "issues", "issues:0")
    database.add_gh_watch(2, "a/b", "release", "release:v1")

    # 按 repo, kind 排序
    assert [r["kind"] for r in database.list_gh_watches(1)] == ["release", "commit", "issues"]
    assert len(database.all_gh_watches()) == 4

    # upsert：同 chat 同 repo 同 kind 重复订阅覆盖 last_key
    database.add_gh_watch(1, "a/b", "release", "release:v2")
    rows = database.list_gh_watches(1)
    assert len(rows) == 3
    assert [r["last_key"] for r in rows if r["repo"] == "a/b"] == ["release:v2"]

    # 轮询后更新基线（只影响对应 kind）
    database.update_gh_watch_last_key(1, "c/d", "commit", "commit:def")
    assert [
        r["last_key"]
        for r in database.list_gh_watches(1)
        if r["repo"] == "c/d" and r["kind"] == "commit"
    ] == ["commit:def"]

    # 退订：删除该 repo 的所有类型
    assert database.remove_gh_watch(1, "c/d") == 2
    assert database.remove_gh_watch(1, "c/d") == 0
    assert [r["repo"] for r in database.list_gh_watches(1)] == ["a/b"]
    assert len(database.all_gh_watches()) == 2


def test_gh_watches_migration_from_old_schema(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "old.db")
    import sqlite3

    conn = sqlite3.connect(tmp_path / "old.db")
    conn.execute(
        """
        CREATE TABLE gh_watches (
            chat_id  INTEGER NOT NULL,
            repo     TEXT NOT NULL,
            last_key TEXT NOT NULL,
            PRIMARY KEY (chat_id, repo)
        )
        """
    )
    conn.execute("INSERT INTO gh_watches VALUES (1, 'a/b', 'release:v1')")
    conn.execute("INSERT INTO gh_watches VALUES (1, 'c/d', 'commit:abc')")
    conn.commit()
    conn.close()

    # init_db 触发迁移：按 last_key 前缀推断 kind，数据不丢
    database.init_db()
    rows = {(r["repo"], r["kind"], r["last_key"]) for r in database.all_gh_watches()}
    assert rows == {("a/b", "release", "release:v1"), ("c/d", "commit", "commit:abc")}

