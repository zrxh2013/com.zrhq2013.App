from urllib.parse import quote

import aiohttp

TIMEOUT = aiohttp.ClientTimeout(total=10)

WEATHER_FORMAT = "%l：%c %t（体感 %f）湿度 %h"


class ExternalAPIError(Exception):
    """外部 API 异常，文案可直接展示给用户。"""


async def get_weather(city: str) -> str:
    async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
        async with session.get(
            f"https://wttr.in/{quote(city)}",
            params={"format": WEATHER_FORMAT},
        ) as resp:
            if resp.status != 200:
                raise ExternalAPIError(f"天气服务返回 {resp.status}")
            return (await resp.text()).strip()


async def get_rate(base: str, target: str, amount: float = 1.0) -> str:
    async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
        async with session.get(f"https://open.er-api.com/v6/latest/{quote(base)}") as resp:
            if resp.status != 200:
                raise ExternalAPIError(f"汇率服务返回 {resp.status}")
            data = await resp.json()
    rates = data.get("rates") or {}
    if data.get("result") != "success" or target not in rates:
        raise ExternalAPIError(f"查不到货币 {base} 或 {target}，请检查货币代码")
    rate = float(rates[target])
    return f"{amount:g} {base} ≈ {amount * rate:,.2f} {target}（1 {base} = {rate:g} {target}）"
