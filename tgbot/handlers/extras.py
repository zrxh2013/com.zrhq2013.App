import html
import random

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.types import Message

router = Router(name="extras")


@router.message(Command("id"))
async def cmd_id(message: Message) -> None:
    lines = [f"chat id：<code>{message.chat.id}</code>"]
    if message.from_user:
        lines.append(f"你的用户 id：<code>{message.from_user.id}</code>")
    if message.message_thread_id:
        lines.append(f"话题 id：<code>{message.message_thread_id}</code>")
    await message.answer("\n".join(lines))


@router.message(Command("roll"))
async def cmd_roll(message: Message) -> None:
    parts = (message.text or "").split()
    if len(parts) == 1:
        await message.answer_dice(emoji="🎲")  # Telegram 原生掷骰子动画
        return
    if not parts[1].isdigit() or not 2 <= int(parts[1]) <= 10**9:
        await message.answer("用法：/roll 或 /roll 上限（2-1000000000）")
        return
    await message.answer(f"🎲 随机数：{random.randint(1, int(parts[1]))}")


@router.message(Command("poll"))
async def cmd_poll(message: Message) -> None:
    if not message.from_user:
        return
    raw = (message.text or "").partition(" ")[2]
    segments = [s.strip() for s in raw.split("|") if s.strip()]
    if len(segments) < 3:
        await message.answer(
            "用法：/poll 问题 | 选项A | 选项B\n"
            "至少 2 个选项（用 | 分隔），最多 10 个。"
        )
        return
    question, options = segments[0], segments[1:]
    if not 1 <= len(question) <= 300 or len(options) > 10 or any(len(o) > 100 for o in options):
        await message.answer("问题需 1-300 字，每个选项不超过 100 字。")
        return
    await message.answer_poll(
        question=question,
        options=options,
        is_anonymous=False,
    )


@router.message(F.text.startswith("/"))
async def unknown_command(message: Message) -> None:
    command = html.escape((message.text or "").split()[0])
    await message.answer(f"未知命令 {command}，发送 /help 查看可用命令。")
