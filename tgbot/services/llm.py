import inspect
import json

import aiohttp

from config import LLM_API_BASE, LLM_API_KEY, LLM_MODEL

TIMEOUT = aiohttp.ClientTimeout(total=60)
STREAM_TIMEOUT = aiohttp.ClientTimeout(total=None, connect=10, sock_read=120)


class LLMError(Exception):
    """LLM 请求或响应异常，文案可直接展示给用户。"""


def _check_config() -> None:
    if not (LLM_API_BASE and LLM_API_KEY):
        raise LLMError("未配置 LLM_API_BASE / LLM_API_KEY，请在 .env 中填写")


def _endpoint() -> str:
    return LLM_API_BASE.rstrip("/") + "/chat/completions"


def _headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {LLM_API_KEY}"}


async def chat_completion(messages: list[dict], tools: list | None = None) -> dict:
    """非流式调用，返回完整的 assistant message 字典（含可选 tool_calls）。"""
    _check_config()
    payload: dict = {"model": LLM_MODEL, "messages": messages}
    if tools:
        payload["tools"] = tools
    try:
        async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
            async with session.post(_endpoint(), json=payload, headers=_headers()) as resp:
                if resp.status != 200:
                    body = (await resp.text())[:200]
                    raise LLMError(f"LLM API 返回 {resp.status}：{body}")
                data = await resp.json()
    except aiohttp.ClientError as e:
        raise LLMError(f"LLM 请求失败：{e}") from e
    try:
        return data["choices"][0]["message"]
    except (KeyError, IndexError, TypeError) as e:
        raise LLMError(f"LLM 响应格式异常：{data}") from e


def _process_chunk(chunk: dict, state: dict) -> None:
    """把一个流式 chunk 合并进 state：content 片段与 tool_calls 增量累积。"""
    choice = (chunk.get("choices") or [{}])[0]
    delta = choice.get("delta") or {}
    piece = delta.get("content")
    if piece:
        state["content"].append(piece)
    for call in delta.get("tool_calls") or []:
        idx = call.get("index", 0)
        entry = state["tool_calls"].setdefault(
            idx, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}}
        )
        entry["id"] = call.get("id") or entry["id"]
        fn = call.get("function") or {}
        entry["function"]["name"] += fn.get("name") or ""
        entry["function"]["arguments"] += fn.get("arguments") or ""


def _state_to_message(state: dict) -> dict:
    message: dict = {"role": "assistant", "content": "".join(state["content"])}
    calls = [state["tool_calls"][i] for i in sorted(state["tool_calls"])]
    if calls:
        message["tool_calls"] = calls
    return message


async def stream_completion(
    messages: list[dict],
    tools: list | None = None,
    on_delta=None,
) -> dict:
    """流式调用，每累积出新内容就触发 on_delta(全文)（同步或 async 均可）。

    返回完整 assistant message 字典；SSE 过程中同时累积 tool_calls，
    因此工具调用轮次也能走流式。
    """
    _check_config()
    payload: dict = {"model": LLM_MODEL, "messages": messages, "stream": True}
    if tools:
        payload["tools"] = tools
    state: dict = {"content": [], "tool_calls": {}}
    try:
        async with aiohttp.ClientSession(timeout=STREAM_TIMEOUT) as session:
            async with session.post(_endpoint(), json=payload, headers=_headers()) as resp:
                if resp.status != 200:
                    body = (await resp.text())[:200]
                    raise LLMError(f"LLM API 返回 {resp.status}：{body}")
                async for raw in resp.content:
                    line = raw.decode("utf-8", "ignore").strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    _process_chunk(chunk, state)
                    if on_delta and state["content"]:
                        result = on_delta("".join(state["content"]))
                        if inspect.isawaitable(result):
                            await result
    except aiohttp.ClientError as e:
        raise LLMError(f"LLM 流式请求失败：{e}") from e
    return _state_to_message(state)
