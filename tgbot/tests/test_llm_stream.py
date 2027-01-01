import json

from services.llm import _process_chunk, _state_to_message


def _feed(state, chunks):
    for chunk in chunks:
        _process_chunk(chunk, state)
    return _state_to_message(state)


def test_content_only():
    msg = _feed(
        {"content": [], "tool_calls": {}},
        [
            {"choices": [{"delta": {"role": "assistant", "content": "你"}}]},
            {"choices": [{"delta": {"content": "好"}}]},
            {"choices": [{"delta": {}, "finish_reason": "stop"}]},
        ],
    )
    assert msg == {"role": "assistant", "content": "你好"}


def test_tool_call_fragmented_arguments():
    msg = _feed(
        {"content": [], "tool_calls": {}},
        [
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": "{\"ci"}}]}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "ty\": \"北京\"}"}}]}}]},
        ],
    )
    call = msg["tool_calls"][0]
    assert call["id"] == "call_1"
    assert call["function"]["name"] == "get_weather"
    assert json.loads(call["function"]["arguments"]) == {"city": "北京"}


def test_multiple_tool_calls_keep_index_order():
    msg = _feed(
        {"content": [], "tool_calls": {}},
        [
            {"choices": [{"delta": {"tool_calls": [{"index": 1, "id": "b", "function": {"name": "t2", "arguments": "{}"}}]}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "a", "function": {"name": "t1", "arguments": "{}"}}]}}]},
        ],
    )
    assert [c["id"] for c in msg["tool_calls"]] == ["a", "b"]


def test_keepalive_lines_are_ignored():
    msg = _feed(
        {"content": [], "tool_calls": {}},
        [{"choices": [{"delta": {"content": "ok"}}]}],
    )
    assert msg["content"] == "ok"
