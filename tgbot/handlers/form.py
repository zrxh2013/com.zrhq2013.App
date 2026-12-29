import html

from aiogram import F, Router
from aiogram.filters import Command, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, Message

router = Router(name="form")


class Form(StatesGroup):
    name = State()
    age = State()


async def _start(message: Message, state: FSMContext) -> None:
    await state.set_state(Form.name)
    await message.answer("📝 表单开始。\n请输入你的姓名（发送 /cancel 取消）：")


@router.message(Command("form"), StateFilter(None))
async def cmd_form(message: Message, state: FSMContext) -> None:
    await _start(message, state)


@router.callback_query(F.data == "form:start")
async def cb_form(callback: CallbackQuery, state: FSMContext) -> None:
    await callback.message.edit_reply_markup()
    await _start(callback.message, state)
    await callback.answer()


@router.message(Form.name)
async def process_name(message: Message, state: FSMContext) -> None:
    name = (message.text or "").strip()
    if not 1 <= len(name) <= 32:
        await message.answer("姓名长度需在 1-32 个字符之间，请重新输入：")
        return
    await state.update_data(name=name)
    await state.set_state(Form.age)
    await message.answer(f"收到，{html.escape(name)}。请输入你的年龄（纯数字）：")


@router.message(Form.age)
async def process_age(message: Message, state: FSMContext) -> None:
    raw = (message.text or "").strip()
    if not raw.isdigit() or not 1 <= int(raw) <= 120:
        await message.answer("年龄需是 1-120 的数字，请重新输入：")
        return
    data = await state.get_data()
    await state.clear()
    await message.answer(
        "✅ 表单填写完成：\n"
        f"姓名：{html.escape(data['name'])}\n"
        f"年龄：{raw}"
    )


@router.message(Command("cancel"), StateFilter("*"))
async def cmd_cancel(message: Message, state: FSMContext) -> None:
    await state.clear()
    await message.answer("已取消当前操作。")
