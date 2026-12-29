from aiogram import F, Router
from aiogram.filters import Command, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import Message

from config import LLM_SYSTEM_PROMPT
from services.llm import LLMError, chat_completion

router = Router(name="ai")

MAX_HISTORY = 20  # 连续对话保留最近 20 条消息（含问答双方）
REPLY_LIMIT = 4000  # 单条消息上限 4096，留出余量

# 连续对话历史：(chat_id, user_id) -> messages；重启即清空，生产可换 Redis
_HISTORY: dict[tuple[int, int], list[dict]] = {}


class AIChat(StatesGroup):
    active = State()


def split_reply(text: str, limit: int = REPLY_LIMIT) -> list[str]:
    return [text[i : i + limit] for i in range(0, len(text), limit)] or [""]


def _build_messages(chat_id: int, user_id: int) -> list[dict]:
    messages: list[dict] = []
    if LLM_SYSTEM_PROMPT:
        messages.append({"role": "system", "content": LLM_SYSTEM_PROMPT})
    messages.extend(_HISTORY.get((chat_id, user_id), []))
    return messages


async def _send_answer(message: Message, placeholder: Message, answer: str) -> None:
    chunks = split_reply(answer)
    try:
        await placeholder.edit_text(chunks[0])
    except Exception:  # 内容未变化等编辑失败时退回直接发送
        await message.answer(chunks[0])
    for chunk in chunks[1:]:
        await message.answer(chunk)


async def _ask(message: Message, chat_id: int, user_id: int, question: str, remember: bool) -> None:
    if remember:
        history = _HISTORY.setdefault((chat_id, user_id), [])
        history.append({"role": "user", "content": question})
        messages = _build_messages(chat_id, user_id)
    else:
        messages = _build_messages(chat_id, user_id) + [{"role": "user", "content": question}]

    placeholder = await message.answer("🤔 思考中…")
    try:
        answer = await chat_completion(messages)
    except LLMError as e:
        await placeholder.edit_text(f"❌ {e}")
        return
    if remember:
        history.append({"role": "assistant", "content": answer})
        del history[:-MAX_HISTORY]
    await _send_answer(message, placeholder, answer)


@router.message(Command("chat"), StateFilter(None))
async def cmd_chat(message: Message, state: FSMContext) -> None:
    _HISTORY.pop((message.chat.id, message.from_user.id), None)
    await state.set_state(AIChat.active)
    await message.answer(
        "🤖 已进入 AI 对话模式，我会记住上下文。\n"
        "发送 /chat_end 或 /cancel 退出。"
    )


@router.message(Command("chat_end"), AIChat.active)
async def cmd_chat_end(message: Message, state: FSMContext) -> None:
    _HISTORY.pop((message.chat.id, message.from_user.id), None)
    await state.clear()
    await message.answer("已退出 AI 对话模式。")


@router.message(AIChat.active, F.text)
async def on_chat_message(message: Message) -> None:
    await _ask(
        message,
        message.chat.id,
        message.from_user.id,
        message.text or "",
        remember=True,
    )


@router.message(AIChat.active)
async def on_chat_non_text(message: Message) -> None:
    await message.answer("AI 对话模式暂只支持文字消息。")


@router.message(Command("ask"), StateFilter(None))
async def cmd_ask(message: Message) -> None:
    question = (message.text or "").partition(" ")[2].strip()
    if not question:
        await message.answer("用法：/ask 你的问题，如 /ask 用一句话解释量子纠缠")
        return
    await _ask(message, message.chat.id, message.from_user.id, question, remember=False)
