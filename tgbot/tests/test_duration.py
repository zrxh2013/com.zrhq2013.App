from datetime import timedelta

from handlers.reminder import parse_duration


def test_combinations():
    assert parse_duration("1h30m") == timedelta(hours=1, minutes=30)
    assert parse_duration("10m") == timedelta(minutes=10)
    assert parse_duration("45s") == timedelta(seconds=45)
    assert parse_duration("2h") == timedelta(hours=2)


def test_invalid():
    assert parse_duration("abc") is None
    assert parse_duration("0m") is None
    assert parse_duration("") is None
    assert parse_duration("1x") is None
