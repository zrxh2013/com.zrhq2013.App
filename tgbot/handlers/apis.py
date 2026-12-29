from aiogram import Router
from aiogram.filters import Command
from aiogram.types import Message

from services.webapi import ExternalAPIError, get_rate, get_weather

router = Router(name="apis")


@router.message(Command("weather"))
async def cmd_weather(message: Message) -> None:
    city = (message.text or "").partition(" ")[2].strip()
    if not city:
        await message.answer("用法：/weather 城市名（如 /weather 北京）")
        return
    try:
        report = await get_weather(city)
    except ExternalAPIError as e:
        await message.answer(f"天气查询失败：{e}")
        return
    await message.answer(report)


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
        await message.answer(await get_rate(base, target, amount))
    except ExternalAPIError as e:
        await message.answer(f"汇率查询失败：{e}")
