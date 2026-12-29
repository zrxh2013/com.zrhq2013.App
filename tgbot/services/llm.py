import aiohttp
from config import LLM_API_BASE, LLM_API_KEY, LLM_MODEL

TIMEOUT = aiohttp.ClientTimeout(total=60)


class LLMError(Exception):
    """LLM 请求或响应异常，文案可直接展示给用户。"""


async def chat_completion(messages: list[dict]) -> str:
    """调用 OpenAI 兼容的 /chat/completions 接口，返回助手回复文本。"""
    if not (LLM_API_BASE and LLM_API_KEY):
        raise LLMError("未配置 LLM_API_BASE / LLM_API_KEY，请在 .env 中填写")
    url = LLM_API_BASE.rstrip("/") + "/chat/completions"
    payload = {"model": LLM_MODEL, "messages": messages}
    headers = {"Authorization": f"Bearer {LLM_API_KEY}"}
    try:
        async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
            async with session.post(url, json=payload, headers=headers) as resp:
                if resp.status != 200:
                    body = (await resp.text())[:200]
                    raise LLMError(f"LLM API 返回 {resp.status}：{body}")
                data = await resp.json()
    except aiohttp.ClientError as e:
        raise LLMError(f"LLM 请求失败：{e}") from e
    try:
        return data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as e:
        raise LLMError(f"LLM 响应格式异常：{data}") from e
