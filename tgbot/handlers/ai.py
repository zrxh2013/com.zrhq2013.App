import json
import time

from aiogram import F, Router
from aiogram.filters import Command, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import BufferedInputFile, Message

from config import LLM_SYSTEM_PROMPT
from services import database
from services.llm import LLMError, stream_completion
from services.tools import TOOLS, execute_tool

router = Router(name="ai")

MAX_HISTORY = 20  # 连续对话保留最近 20 条消息（含问答双方）
MAX_TOOL_ROUNDS = 3  # 防止模型无限连环调用工具
EXPORT_LIMIT = 200  # /export 最多导出的消息条数
REPLY_LIMIT = 4000  # 单条消息上限 4096，留出余量
EDIT_INTERVAL = 2.0  # 流式输出编辑限频（秒）

ROLE_NAMES = {"user": "用户", "assistant": "助手"}


class AIChat(StatesGroup):
    active = State()


def format_history(messages: list[dict]) -> str:
    return "\n\n".join(
        f"[{ROLE_NAMES.get(m['role'], m['role'])}] {m['content']}" for m in messages
    )


class StreamEditor:
    """流式输出时限频编辑占位消息，实现打字机效果。"""

    def __init__(self, placeholder: Message) -> None:
        self.placeholder = placeholder
        self.last_edit = 0.0

    async def __call__(self, text: str) -> None:
        now = time.monotonic()
        if not text or now - self.last_edit < EDIT_INTERVAL:
            return
        self.last_edit = now
        try:
            await self.placeholder.edit_text(text[:REPLY_LIMIT])
        except Exception:  # 编辑失败（如内容未变化）不中断流式
            pass


def split_reply(text: str, limit: int = REPLY_LIMIT) -> list[str]:
    return [text[i : i + limit] for i in range(0, len(text), limit)] or [""]


def _build_messages(chat_id: int, user_id: int, extra_user: str | None = None) -> list[dict]:
    messages: list[dict] = []
    if LLM_SYSTEM_PROMPT:
        messages.append({"role": "system", "content": LLM_SYSTEM_PROMPT})
    messages.extend(database.get_history_messages(chat_id, user_id, MAX_HISTORY))
    if extra_user is not None:
        messages.append({"role": "user", "content": extra_user})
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
        database.append_history(chat_id, user_id, "user", question)
        messages = _build_messages(chat_id, user_id)
    else:
        messages = _build_messages(chat_id, user_id, extra_user=question)

    placeholder = await message.answer("🤔 思考中…")
    editor = StreamEditor(placeholder)
    try:
        reply = await stream_completion(messages, tools=TOOLS, on_delta=editor)
        rounds = 0
        while reply.get("tool_calls") and rounds < MAX_TOOL_ROUNDS:
            rounds += 1
            messages.append(reply)
            for call in reply["tool_calls"]:
                result = await execute_tool(call)
                try:
                    payload = json.loads(result)
                except json.JSONDecodeError:
                    payload = {}
                database.log_tool_call(
                    chat_id=chat_id,
                    user_id=user_id,
                    tool=call["function"].get("name", "?"),
                    arguments=call["function"].get("arguments") or "{}",
                    result=result,
                    success="error" not in payload,
                )
                messages.append(
                    {"role": "tool", "tool_call_id": call["id"], "content": result}
                )
            reply = await stream_completion(messages, tools=TOOLS, on_delta=editor)
    except LLMError as e:
        await placeholder.edit_text(f"❌ {e}")
        return

    answer = (reply.get("content") or "").strip() or "（模型没有返回内容）"
    if remember:
        database.append_history(chat_id, user_id, "assistant", answer)
    await _send_answer(message, placeholder, answer)


@router.message(Command("chat"), StateFilter(None))
async def cmd_chat(message: Message, state: FSMContext) -> None:
    database.clear_history(message.chat.id, message.from_user.id)
    await state.set_state(AIChat.active)
    await message.answer(
        "🤖 已进入 AI 对话模式：上下文持久化，还能让我调用天气/汇率工具。\n"
        "发送 /chat_end 或 /cancel 退出。"
    )


@router.message(Command("chat_end"), AIChat.active)
async def cmd_chat_end(message: Message, state: FSMContext) -> None:
    database.clear_history(message.chat.id, message.from_user.id)
    await state.clear()
    await message.answer("已退出 AI 对话模式，上下文已清空。")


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
        await message.answer("用法：/ask 你的问题，如 /ask 京都明天适合穿什么")
        return
    await _ask(message, message.chat.id, message.from_user.id, question, remember=False)


@router.message(Command("export"), StateFilter(None))
async def cmd_export(message: Message) -> None:
    """导出自己最近的 AI 对话记录（/chat 模式产生的内容）为 txt 文件。"""
    messages = database.get_history_messages(
        message.chat.id, message.from_user.id, EXPORT_LIMIT
    )
    if not messages:
        await message.answer("还没有可导出的对话记录。用 /chat 开始一次对话。")
        return
    content = format_history(messages)
    await message.answer_document(
        BufferedInputFile(content.encode("utf-8"), filename="chat_history.txt"),
        caption=f"共 {len(messages)} 条消息",
    )
