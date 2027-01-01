from handlers.digest import MAX_CITIES, _build_digest_messages


def test_build_digest_messages_with_facts():
    msgs = _build_digest_messages(["北京：☀️ +20°C", "1 USD = 7 CNY"])
    assert msgs[0]["role"] == "system"
    assert "早报" in msgs[0]["content"]
    assert msgs[1]["role"] == "user"
    assert "北京：☀️ +20°C" in msgs[1]["content"]
    assert "1 USD = 7 CNY" in msgs[1]["content"]


def test_build_digest_messages_empty_facts():
    msgs = _build_digest_messages([])
    assert "暂无数据" in msgs[1]["content"]


def test_max_cities_reasonable():
    assert 1 <= MAX_CITIES <= 10
