import json
import re
from datetime import datetime, timedelta
from pathlib import Path

from aiogram import Bot, F, Router
from aiogram.filters import Command
from aiogram.types import CallbackQuery, Message

from services.scheduler import scheduler

router = Router(name="reminder")

SUBSCRIBERS_FILE = Path("data/subscribers.json")

# 内存存储：重启后提醒会丢失，生产环境建议换成数据库
_reminders: dict[int, list[dict]] = {}
_subscribers: set[int] = set()

DURATION_RE = re.compile(r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$")

REMIND_HELP = (
    "⏰ 提醒用法：\n"
    "/remind 10m 喝水\n"
    "/remind 1h30m 开会\n"
    "时间支持 h/m/s 组合，提醒内容跟在后面。\n"
    "/reminds 查看列表，/remind_del 序号 删除。"
)


def parse_duration(text: str) -> timedelta | None:
    m = DURATION_RE.match(text.strip())
    if not m or not any(m.groups()):
        return None
    h, mi, s = (int(g) if g else 0 for g in m.groups())
    td = timedelta(hours=h, minutes=mi, seconds=s)
    return td if td > timedelta(0) else None


def _load_subscribers() -> None:
    if SUBSCRIBERS_FILE.exists():
        _subscribers.update(json.loads(SUBSCRIBERS_FILE.read_text()))


def _save_subscribers() -> None:
    SUBSCRIBERS_FILE.parent.mkdir(parents=True, exist_ok=True)
    SUBSCRIBERS_FILE.write_text(json.dumps(sorted(_subscribers)))


async def _send_reminder(bot: Bot, chat_id: int, text: str) -> None:
    await bot.send_message(chat_id, f"⏰ 提醒：{text}")


async def daily_broadcast(bot: Bot) -> None:
    for chat_id in _subscribers:
        await bot.send_message(chat_id, "☀️ 每日播报：早安！新的一天开始了。")


def setup_reminder_jobs(bot: Bot) -> None:
    """在 bot.py 中调用：加载订阅者并注册每日推送任务。"""
    _load_subscribers()
    scheduler.add_job(daily_broadcast, "cron", hour=9, minute=0, args=[bot])


@router.message(Command("remind"))
async def cmd_remind(message: Message) -> None:
    parts = (message.text or "").split(maxsplit=2)
    if len(parts) < 3:
        await message.answer(REMIND_HELP)
        return
    td = parse_duration(parts[1])
    if td is None or td > timedelta(days=30):
        await message.answer("时间格式不对，或超过 30 天上限。\n" + REMIND_HELP)
        return
    text = parts[2]
    run_at = datetime.now(scheduler.timezone) + td
    job = scheduler.add_job(
        _send_reminder,
        "date",
        run_date=run_at,
        args=[message.bot, message.chat.id, text],
    )
    _reminders.setdefault(message.chat.id, []).append(
        {"job_id": job.id, "text": text, "run_at": run_at}
    )
    await message.answer(f"好的，将在 {run_at:%H:%M:%S} 提醒你：{text}")


@router.message(Command("reminds"))
async def cmd_reminds(message: Message) -> None:
    items = _reminders.get(message.chat.id, [])
    now = datetime.now(scheduler.timezone)
    if not items:
        await message.answer("当前没有提醒。用 /remind 10m 喝水 添加一个。")
        return
    lines = [
        f"{i + 1}. [{item['run_at']:%m-%d %H:%M}]（还剩 {item['run_at'] - now}）{item['text']}"
        for i, item in enumerate(items)
    ]
    await message.answer("你的提醒：\n" + "\n".join(lines))


@router.message(Command("remind_del"))
async def cmd_remind_del(message: Message) -> None:
    parts = (message.text or "").split()
    items = _reminders.get(message.chat.id, [])
    if len(parts) != 2 or not parts[1].isdigit() or not 1 <= int(parts[1]) <= len(items):
        await message.answer(f"用法：/remind_del 序号（当前共 {len(items)} 条）")
        return
    item = items.pop(int(parts[1]) - 1)
    scheduler.remove_job(item["job_id"])
    await message.answer(f"已删除提醒：{item['text']}")


@router.callback_query(F.data == "remind:help")
async def cb_remind_help(callback: CallbackQuery) -> None:
    await callback.message.edit_text(REMIND_HELP)
    await callback.answer()


@router.message(Command("subscribe"))
async def cmd_subscribe(message: Message) -> None:
    _subscribers.add(message.chat.id)
    _save_subscribers()
    await message.answer("✅ 已订阅每日 09:00 推送。")


@router.message(Command("unsubscribe"))
async def cmd_unsubscribe(message: Message) -> None:
    _subscribers.discard(message.chat.id)
    _save_subscribers()
    await message.answer("已退订每日推送。")
