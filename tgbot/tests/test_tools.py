import json

from services.tools import TOOLS, execute_tool, tool_schemas


def test_registry_exports_openai_schemas():
    names = [t["function"]["name"] for t in TOOLS]
    assert names == ["get_weather", "get_exchange_rate"]
    assert all(t["type"] == "function" for t in TOOLS)
    # tool_schemas 应与模块级 TOOLS 一致
    assert tool_schemas() == TOOLS


def test_schema_required_fields():
    weather = next(t for t in TOOLS if t["function"]["name"] == "get_weather")
    assert weather["function"]["parameters"]["required"] == ["city"]
    rate = next(t for t in TOOLS if t["function"]["name"] == "get_exchange_rate")
    assert rate["function"]["parameters"]["required"] == ["base", "target"]
    assert rate["function"]["parameters"]["properties"]["amount"]["default"] == 1.0


async def test_unknown_tool():
    out = json.loads(await execute_tool({"function": {"name": "nope", "arguments": "{}"}}))
    assert out["error"] == "unknown tool: nope"


async def test_invalid_json_arguments():
    out = json.loads(
        await execute_tool({"function": {"name": "get_weather", "arguments": "{bad"}})
    )
    assert out["error"].startswith("invalid arguments")


async def test_missing_required_field():
    out = json.loads(
        await execute_tool({"function": {"name": "get_weather", "arguments": "{}"}})
    )
    assert out["error"].startswith("invalid arguments")


async def test_arguments_not_a_dict():
    out = json.loads(
        await execute_tool(
            {"function": {"name": "get_weather", "arguments": json.dumps(["x"])}}
        )
    )
    assert out["error"].startswith("invalid arguments")
