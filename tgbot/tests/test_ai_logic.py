from handlers.ai import MAX_HISTORY, REPLY_LIMIT, format_history, split_reply


def test_split_reply_cases():
    assert split_reply("") == [""]
    assert split_reply("hi") == ["hi"]
    chunks = split_reply("a" * (REPLY_LIMIT * 2 + 1))
    assert len(chunks) == 3
    assert all(len(c) <= REPLY_LIMIT for c in chunks)


def test_constants_reasonable():
    assert 0 < MAX_HISTORY <= 50
    assert REPLY_LIMIT < 4096


def test_format_history():
    msgs = [
        {"role": "user", "content": "在吗"},
        {"role": "assistant", "content": "在的"},
        {"role": "tool", "content": "raw"},
    ]
    assert format_history(msgs) == "[用户] 在吗\n\n[助手] 在的\n\n[tool] raw"
    assert format_history([]) == ""
