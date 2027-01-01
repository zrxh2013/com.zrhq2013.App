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
