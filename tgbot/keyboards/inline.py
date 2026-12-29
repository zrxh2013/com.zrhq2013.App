from aiogram.types import InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder


def main_menu() -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text="📝 填写表单", callback_data="form:start")
    kb.button(text="⏰ 提醒用法", callback_data="remind:help")
    kb.button(text="ℹ️ 关于", callback_data="about")
    kb.adjust(1)
    return kb.as_markup()
