import asyncio
import html
from datetime import datetime, timedelta, timezone

from aiogram import F, Router
from aiogram.filters import BaseFilter, Command
from aiogram.types import ChatPermissions, Message

from config import ADMIN_IDS
from services import database
from services.storage import all_subscribers

router = Router(name="admin")

NOT_REPLY = "请先回复目标成员的消息，再使用该命令。"
NO_RIGHTS = "操作失败：请确认机器人已是群管理员且拥有相应权限。"


class IsAdmin(BaseFilter):
    async def __call__(self, message: Message) -> bool:
        return bool(message.from_user and message.from_user.id in ADMIN_IDS)


@router.message(Command("broadcast"), IsAdmin())
async def cmd_broadcast(message: Message) -> None:
    text = (message.text or "").partition(" ")[2].strip()
    if not text:
        await message.answer("用法：/broadcast 要推送的内容\n将发送给所有订阅者。")
        return
    status = await message.answer("开始推送…")
    ok = failed = 0
    for chat_id in all_subscribers():
        try:
            await message.bot.send_message(chat_id, f"📢 {text}")
            ok += 1
        except Exception:
            failed += 1
        await asyncio.sleep(0.05)  # 限制发送速率，避免触发 30 msg/s
    await status.edit_text(f"推送完成：成功 {ok}，失败 {failed}")


@router.message(Command("broadcast"))
async def cmd_broadcast_denied(message: Message) -> None:
    await message.answer("该命令仅管理员可用。请先在 .env 配置 ADMIN_IDS。")


@router.message(Command("toolstats"), IsAdmin())
async def cmd_toolstats(message: Message) -> None:
    rows = database.tool_stats()
    if not rows:
        await message.answer("还没有 AI 工具调用记录。")
        return
    lines = [f"{row['tool']}: 成功 {row['ok'] or 0}/{row['total']}" for row in rows]
    await message.answer("🔧 AI 工具调用统计：\n" + "\n".join(lines))


@router.message(Command("toolstats"))
async def cmd_toolstats_denied(message: Message) -> None:
    await message.answer("该命令仅管理员可用。请先在 .env 配置 ADMIN_IDS。")


def _target(message: Message) -> int | None:
    if not message.reply_to_message or not message.reply_to_message.from_user:
        return None
    return message.reply_to_message.from_user.id


def _mention(message: Message) -> str:
    user = message.reply_to_message.from_user
    name = html.escape(user.full_name)
    return f'<a href="tg://user?id={user.id}">{name}</a>'


@router.message(Command("ban"), F.reply_to_message)
async def cmd_ban(message: Message) -> None:
    try:
        await message.chat.ban(_target(message))
        await message.answer(f"🔨 已封禁 {_mention(message)}")
    except Exception:
        await message.answer(NO_RIGHTS)


@router.message(Command("ban"))
async def cmd_ban_usage(message: Message) -> None:
    await message.answer(NOT_REPLY)


@router.message(Command("mute"), F.reply_to_message)
async def cmd_mute(message: Message) -> None:
    parts = (message.text or "").split()
    minutes = int(parts[1]) if len(parts) == 2 and parts[1].isdigit() else 10
    until = datetime.now(timezone.utc) + timedelta(minutes=minutes)
    try:
        await message.chat.restrict(
            _target(message),
            permissions=ChatPermissions(can_send_messages=False),
            until_date=until,
        )
        await message.answer(f"🔇 已禁言 {_mention(message)} {minutes} 分钟")
    except Exception:
        await message.answer(NO_RIGHTS)


@router.message(Command("mute"))
async def cmd_mute_usage(message: Message) -> None:
    await message.answer(NOT_REPLY)


@router.message(Command("unmute"), F.reply_to_message)
async def cmd_unmute(message: Message) -> None:
    try:
        await message.chat.restrict(
            _target(message),
            permissions=ChatPermissions(
                can_send_messages=True,
                can_send_audios=True,
                can_send_documents=True,
                can_send_photos=True,
                can_send_videos=True,
                can_send_video_notes=True,
                can_send_voice_notes=True,
                can_send_polls=True,
                can_send_other_messages=True,
                can_add_web_page_previews=True,
            ),
        )
        await message.answer(f"🔊 已解除 {_mention(message)} 的禁言")
    except Exception:
        await message.answer(NO_RIGHTS)


@router.message(Command("unmute"))
async def cmd_unmute_usage(message: Message) -> None:
    await message.answer(NOT_REPLY)


@router.message(Command("del"), F.reply_to_message)
async def cmd_del(message: Message) -> None:
    try:
        await message.reply_to_message.delete()
        await message.delete()
    except Exception:
        await message.answer(NO_RIGHTS)


@router.message(F.new_chat_members)
async def welcome(message: Message) -> None:
    names = "、".join(
        html.escape(member.full_name) for member in (message.new_chat_members or [])
    )
    await message.answer(f"👋 欢迎 {names} 加入本群！发送 /help 查看我能做什么。")
