import html
from urllib.parse import quote

import aiohttp
from aiogram import Router
from aiogram.filters import Command
from aiogram.types import Message

router = Router(name="apis")

TIMEOUT = aiohttp.ClientTimeout(total=10)


@router.message(Command("weather"))
async def cmd_weather(message: Message) -> None:
    city = (message.text or "").partition(" ")[2].strip()
    if not city:
        await message.answer("用法：/weather 城市名（如 /weather 北京）")
        return
    try:
        async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
            async with session.get(
                f"https://wttr.in/{quote(city)}",
                params={"format": "%l：%c %t（体感 %f）湿度 %h"},
            ) as resp:
                resp.raise_for_status()
                report = await resp.text()
    except Exception:
        await message.answer("天气查询失败，请稍后再试。")
        return
    await message.answer(html.escape(report.strip()))


@router.message(Command("rate"))
async def cmd_rate(message: Message) -> None:
    parts = (message.text or "").split()
    if len(parts) not in (3, 4):
        await message.answer("用法：/rate USD CNY [金额]，如 /rate USD CNY 100")
        return
    base, target = parts[1].upper(), parts[2].upper()
    try:
        amount = float(parts[3]) if len(parts) == 4 else 1.0
    except ValueError:
        amount = 0.0
    if amount <= 0:
        await message.answer("金额需为正数。用法：/rate USD CNY 100")
        return
    try:
        async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
            async with session.get(f"https://open.er-api.com/v6/latest/{base}") as resp:
                resp.raise_for_status()
                data = await resp.json()
    except Exception:
        await message.answer("汇率查询失败，请稍后再试。")
        return
    rates = data.get("rates") or {}
    if data.get("result") != "success" or target not in rates:
        await message.answer("查不到该货币，请检查货币代码（如 USD、CNY、EUR）。")
        return
    rate = float(rates[target])
    await message.answer(
        f"{amount:g} {base} ≈ {amount * rate:,.2f} {target}\n"
        f"汇率：1 {base} = {rate:g} {target}"
    )
