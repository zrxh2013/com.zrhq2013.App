import html
import logging

from aiogram import Bot, Router
from aiogram.filters import Command
from aiogram.types import Message

from config import DIGEST_HOUR, DIGEST_MINUTE
from services import database
from services.llm import LLMError, chat_completion
from services.scheduler import scheduler
from services.webapi import ExternalAPIError, get_rate, get_weather

router = Router(name="digest")

MAX_CITIES = 5
DIGEST_SYSTEM_PROMPT = (
    "你是一名早报编辑。根据用户提供的实时数据，写一份不超过 150 字的中文早报，"
    "包含天气与汇率要点，语气自然，不要使用 Markdown 或 HTML 语法。"
)


def _build_digest_messages(facts: list[str]) -> list[dict]:
    data_text = "\n".join(facts) or "（暂无数据）"
    return [
        {"role": "system", "content": DIGEST_SYSTEM_PROMPT},
        {
            "role": "user",
            "content": f"请根据以下实时数据写一份中文早报：\n{data_text}",
        },
    ]


async def generate_digest(bot: Bot, chat_id: int, cities: list[str]) -> None:
    """抓取实时数据并让 LLM 写成早报；LLM 不可用时退回纯数据文本。"""
    facts: list[str] = []
    for city in cities[:MAX_CITIES]:
        try:
            facts.append(await get_weather(city))
        except ExternalAPIError:
            facts.append(f"{city}：天气查询失败")
    try:
        facts.append(await get_rate("USD", "CNY"))
    except ExternalAPIError:
        pass

    fallback = "📰 早报数据：\n" + "\n".join(facts)
    try:
        reply = await chat_completion(_build_digest_messages(facts))
        text = (reply.get("content") or "").strip()
    except LLMError:
        text = ""
    await bot.send_message(chat_id, f"📰 AI 早报\n\n{html.escape(text or fallback)}")


async def run_digest_for_all(bot: Bot) -> None:
    for chat_id, cities in database.all_digest_prefs():
        try:
            await generate_digest(bot, chat_id, cities)
        except Exception:
            logging.getLogger(__name__).warning("早报推送失败 chat_id=%s", chat_id, exc_info=True)


def setup_digest_jobs(bot: Bot) -> None:
    """在 bot.py 中调用：注册每日 AI 早报定时任务。"""
    scheduler.add_job(
        run_digest_for_all,
        "cron",
        hour=DIGEST_HOUR,
        minute=DIGEST_MINUTE,
        args=[bot],
    )


@router.message(Command("digest"))
async def cmd_digest(message: Message) -> None:
    raw = (message.text or "").partition(" ")[2].strip()
    if not raw:
        cities = database.get_digest_cities(message.chat.id)
        if cities:
            await message.answer(
                f"当前早报城市：{', '.join(cities)}\n"
                f"每天 {DIGEST_HOUR:02d}:{DIGEST_MINUTE:02d} 推送。\n"
                "修改：/digest 城市1 城市2（最多 5 个，空格分隔）\n"
                "退订：/digest_off"
            )
        else:
            await message.answer(
                "用法：/digest 北京 上海\n"
                f"订阅每日 {DIGEST_HOUR:02d}:{DIGEST_MINUTE:02d} 的 AI 早报"
                "（自动汇总天气和 USD/CNY 汇率），最多 5 个城市。"
            )
        return
    # 去重保序，最多 MAX_CITIES 个
    cities = list(dict.fromkeys(raw.split()))[:MAX_CITIES]
    database.set_digest_cities(message.chat.id, cities)
    await message.answer(
        f"✅ 已订阅 AI 早报（每天 {DIGEST_HOUR:02d}:{DIGEST_MINUTE:02d}）："
        f"{', '.join(cities)}"
    )


@router.message(Command("digest_off"))
async def cmd_digest_off(message: Message) -> None:
    database.delete_digest_prefs(message.chat.id)
    await message.answer("已退订 AI 早报。")
