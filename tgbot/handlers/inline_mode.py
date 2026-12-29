import html

from aiogram import Router
from aiogram.types import (
    InlineQuery,
    InlineQueryResultArticle,
    InputTextMessageContent,
)

router = Router(name="inline_mode")

# 用法提示：需先在 BotFather 执行 /setinline 为机器人开通内联模式
DEFAULT_PRESETS = [
    ("📢 广播格式", "发送带广播前缀的消息", "<b>📢 请注意：</b>"),
    ("✅ 确认", "发送确认消息", "✅ 收到，已完成。"),
    ("👍 点赞", "发送点赞消息", "👍 好样的！"),
]


def _article(article_id: str, title: str, description: str, text: str) -> InlineQueryResultArticle:
    return InlineQueryResultArticle(
        id=article_id,
        title=title,
        description=description,
        input_message_content=InputTextMessageContent(
            message_text=text,
            parse_mode="HTML",
        ),
    )


@router.inline_query
async def inline_echo(query: InlineQuery) -> None:
    text = query.query.strip()
    if not text:
        results = [
            _article(str(i), title, desc, content)
            for i, (title, desc, content) in enumerate(DEFAULT_PRESETS, start=1)
        ]
    else:
        safe = html.escape(text)
        results = [
            _article("1", "原文发送", "按输入原样发送", safe),
            _article("2", "加粗发送", "加粗后发送", f"<b>{safe}</b>"),
            _article("3", "📢 广播格式", "加广播前缀发送", f"📢 {safe}"),
        ]
    await query.answer(results, cache_time=5, is_personal=True)
