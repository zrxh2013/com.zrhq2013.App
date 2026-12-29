import json

from services.webapi import ExternalAPIError, get_rate, get_weather

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_weather",
            "description": "查询指定城市的实时天气",
            "parameters": {
                "type": "object",
                "properties": {
                    "city": {"type": "string", "description": "城市名，如 北京 / Tokyo"}
                },
                "required": ["city"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_exchange_rate",
            "description": "查询货币汇率并可按金额换算",
            "parameters": {
                "type": "object",
                "properties": {
                    "base": {"type": "string", "description": "基准货币代码，如 USD"},
                    "target": {"type": "string", "description": "目标货币代码，如 CNY"},
                    "amount": {"type": "number", "description": "换算金额，默认 1"},
                },
                "required": ["base", "target"],
            },
        },
    },
]


async def execute_tool(call: dict) -> str:
    """执行模型的工具调用，结果以 JSON 字符串回传给模型；异常也包装为 JSON。"""
    function = call.get("function") or {}
    name = function.get("name", "")
    try:
        args = json.loads(function.get("arguments") or "{}")
    except json.JSONDecodeError:
        args = None
    if not isinstance(args, dict):
        return json.dumps({"error": "invalid arguments"}, ensure_ascii=False)
    try:
        if name == "get_weather":
            return json.dumps(
                {"weather": await get_weather(str(args["city"]))}, ensure_ascii=False
            )
        if name == "get_exchange_rate":
            rate = await get_rate(
                str(args["base"]).upper(),
                str(args["target"]).upper(),
                float(args.get("amount", 1.0)),
            )
            return json.dumps({"rate": rate}, ensure_ascii=False)
        return json.dumps({"error": f"unknown tool: {name}"}, ensure_ascii=False)
    except (KeyError, TypeError, ValueError) as e:
        return json.dumps({"error": f"bad arguments: {e}"}, ensure_ascii=False)
    except ExternalAPIError as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)
