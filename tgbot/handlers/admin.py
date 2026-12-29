import html
from datetime import datetime, timedelta, timezone

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.types import ChatPermissions, Message

router = Router(name="admin")

NOT_REPLY = "请先回复目标成员的消息，再使用该命令。"
NO_RIGHTS = "操作失败：请确认机器人已是群管理员且拥有相应权限。"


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
