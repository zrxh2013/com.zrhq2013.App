import re
from datetime import datetime, timedelta

from aiogram import Bot, F, Router
from aiogram.filters import Command
from aiogram.types import CallbackQuery, Message
from apscheduler.jobstores.base import JobLookupError

from services import database
from services.scheduler import scheduler
from services.storage import add_subscriber, all_subscribers, load_subscribers, remove_subscriber

router = Router(name="reminder")

DURATION_RE = re.compile(r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$")
MAX_DELAY = timedelta(days=30)

REMIND_HELP = (
    "⏰ 提醒用法：\n"
    "/remind 10m 喝水\n"
    "/remind 1h30m 开会\n"
    "时间支持 h/m/s 组合，提醒内容跟在后面。\n"
    "/reminds 查看列表，/remind_del 序号 删除。\n"
    "提醒已持久化，重启机器人也不会丢。"
)


def parse_duration(text: str) -> timedelta | None:
    m = DURATION_RE.match(text.strip())
    if not m or not any(m.groups()):
        return None
    h, mi, s = (int(g) if g else 0 for g in m.groups())
    td = timedelta(hours=h, minutes=mi, seconds=s)
    return td if td > timedelta(0) else None


async def _fire(bot: Bot, chat_id: int, db_id: int, text: str, late: bool = False) -> None:
    prefix = "⏰（迟到的）提醒" if late else "⏰ 提醒"
    try:
        await bot.send_message(chat_id, f"{prefix}：{text}")
    finally:
        database.delete_reminder_by_id(db_id)


async def daily_broadcast(bot: Bot) -> None:
    for chat_id in all_subscribers():
        await bot.send_message(chat_id, "☀️ 每日播报：早安！新的一天开始了。")


def _schedule(bot: Bot, chat_id: int, db_id: int, text: str, run_at: datetime) -> None:
    scheduler.add_job(
        _fire,
        "date",
        id=f"rem-{db_id}",
        run_date=run_at,
        args=[bot, chat_id, db_id, text],
    )


def setup_reminder_jobs(bot: Bot) -> None:
    """在 bot.py 中调用：建表、加载订阅者，并恢复重启前未触发的提醒。"""
    database.init_db()
    load_subscribers()
    scheduler.add_job(daily_broadcast, "cron", hour=9, minute=0, args=[bot])

    now = datetime.now(scheduler.timezone)
    for row in database.all_reminders():
        run_at = datetime.fromisoformat(row["run_at"])
        if run_at <= now:  # 重启期间错过的提醒：立即补发
            scheduler.add_job(
                _fire,
                "date",
                run_date=now,
                args=[bot, row["chat_id"], row["id"], row["text"], True],
            )
        else:
            _schedule(bot, row["chat_id"], row["id"], row["text"], run_at)


@router.message(Command("remind"))
async def cmd_remind(message: Message) -> None:
    parts = (message.text or "").split(maxsplit=2)
    if len(parts) < 3:
        await message.answer(REMIND_HELP)
        return
    td = parse_duration(parts[1])
    if td is None or td > MAX_DELAY:
        await message.answer("时间格式不对，或超过 30 天上限。\n" + REMIND_HELP)
        return
    text = parts[2]
    run_at = datetime.now(scheduler.timezone) + td
    db_id = database.add_reminder(message.chat.id, text, run_at)
    _schedule(message.bot, message.chat.id, db_id, text, run_at)
    await message.answer(f"好的，将在 {run_at:%H:%M:%S} 提醒你：{text}")


@router.message(Command("reminds"))
async def cmd_reminds(message: Message) -> None:
    rows = database.list_reminders(message.chat.id)
    now = datetime.now(scheduler.timezone)
    if not rows:
        await message.answer("当前没有提醒。用 /remind 10m 喝水 添加一个。")
        return
    lines = []
    for i, row in enumerate(rows):
        run_at = datetime.fromisoformat(row["run_at"])
        lines.append(f"{i + 1}. [{run_at:%m-%d %H:%M}]（还剩 {run_at - now}）{row['text']}")
    await message.answer("你的提醒：\n" + "\n".join(lines))


@router.message(Command("remind_del"))
async def cmd_remind_del(message: Message) -> None:
    parts = (message.text or "").split()
    rows = database.list_reminders(message.chat.id)
    if len(parts) != 2 or not parts[1].isdigit() or not 1 <= int(parts[1]) <= len(rows):
        await message.answer(f"用法：/remind_del 序号（当前共 {len(rows)} 条）")
        return
    row = rows[int(parts[1]) - 1]
    try:
        scheduler.remove_job(f"rem-{row['id']}")
    except JobLookupError:
        pass
    database.delete_reminder_by_id(row["id"])
    await message.answer(f"已删除提醒：{row['text']}")


@router.callback_query(F.data == "remind:help")
async def cb_remind_help(callback: CallbackQuery) -> None:
    await callback.message.edit_text(REMIND_HELP)
    await callback.answer()


@router.message(Command("subscribe"))
async def cmd_subscribe(message: Message) -> None:
    add_subscriber(message.chat.id)
    await message.answer("✅ 已订阅每日 09:00 推送。")


@router.message(Command("unsubscribe"))
async def cmd_unsubscribe(message: Message) -> None:
    remove_subscriber(message.chat.id)
    await message.answer("已退订每日推送。")
