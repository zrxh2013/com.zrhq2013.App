import json
from typing import Awaitable, Callable

from pydantic import BaseModel, Field, ValidationError

from services.webapi import get_rate as _fetch_rate
from services.webapi import get_weather as _fetch_weather

# 注册表：工具名 -> {description, parameters, model, run}
_TOOLS: dict[str, dict] = {}


def tool(description: str, args: type[BaseModel]):
    """装饰器：把一个接收 pydantic 参数模型的异步函数注册为 LLM 工具。

    新增工具只需：定义参数模型 + 用 @tool 装饰异步函数，schema 自动生成。
    """

    def _clean_schema(model: type[BaseModel]) -> dict:
        schema = model.model_json_schema()
        schema.pop("title", None)
        for prop in schema.get("properties", {}).values():
            prop.pop("title", None)
        return schema

    def decorator(func: Callable[[BaseModel], Awaitable[str]]):
        _TOOLS[func.__name__] = {
            "description": description,
            "parameters": _clean_schema(args),
            "model": args,
            "run": func,
        }
        return func

    return decorator


class WeatherArgs(BaseModel):
    city: str = Field(description="城市名，如 北京 / Tokyo")


class RateArgs(BaseModel):
    base: str = Field(description="基准货币代码，如 USD")
    target: str = Field(description="目标货币代码，如 CNY")
    amount: float = Field(default=1.0, description="换算金额")


@tool(description="查询指定城市的实时天气", args=WeatherArgs)
async def get_weather(args: WeatherArgs) -> str:
    return json.dumps({"weather": await _fetch_weather(args.city)}, ensure_ascii=False)


@tool(description="查询货币汇率并可按金额换算", args=RateArgs)
async def get_exchange_rate(args: RateArgs) -> str:
    rate = await _fetch_rate(args.base.upper(), args.target.upper(), args.amount)
    return json.dumps({"rate": rate}, ensure_ascii=False)


def tool_schemas() -> list[dict]:
    """导出 OpenAI function calling 格式的工具定义。"""
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": spec["description"],
                "parameters": spec["parameters"],
            },
        }
        for name, spec in _TOOLS.items()
    ]


async def execute_tool(call: dict) -> str:
    """执行模型的工具调用，结果以 JSON 字符串回传；异常也包装为 JSON。"""
    function = call.get("function") or {}
    name = function.get("name", "")
    spec = _TOOLS.get(name)
    if spec is None:
        return json.dumps({"error": f"unknown tool: {name}"}, ensure_ascii=False)
    try:
        raw = json.loads(function.get("arguments") or "{}")
        model = spec["model"](**raw)
    except (json.JSONDecodeError, TypeError, ValidationError) as e:
        return json.dumps({"error": f"invalid arguments: {e}"}, ensure_ascii=False)
    try:
        return await spec["run"](model)
    except Exception as e:  # 业务异常（含外部 API 失败）回传给模型自愈
        return json.dumps({"error": str(e)}, ensure_ascii=False)


TOOLS = tool_schemas()
