import html

from aiogram import F, Router
from aiogram.filters import Command, CommandStart, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from keyboards.inline import main_menu

router = Router(name="basic")

HELP_TEXT = """<b>命令列表</b>

基础
/start - 开始 & 主菜单
/menu - 主菜单
/help - 本帮助
/cancel - 取消当前操作

🤖 AI 助手（需在 .env 配置 LLM_*）
/ask 问题 - 单次提问，支持流式输出，如 /ask 解释什么是熵
/chat - 连续对话：上下文持久化，可让我查天气/汇率
/chat_end - 退出对话模式并清空上下文
/export - 导出最近的 AI 对话记录为 txt 文件

🧰 实用工具
/id - 查看当前 chat / 用户 id
/roll [上限] - 掷骰子（原生动画）或随机数
/poll 问题 | 选项A | 选项B - 发起投票
/weather 城市名 - 查天气
/rate USD CNY 100 - 汇率换算

🔎 内联模式
在任意聊天输入 @机器人用户名 关键词，
可快捷发送模板消息（需 BotFather /setinline 开通）

🐙 GitHub
/gh repo owner/name - 仓库摘要（star/fork/最新 Release）
/gh issues owner/name - 最近的 open issue
/gh prs owner/name - 最近的 open PR
/gh user 用户名 - 用户概览
/ghnew owner/name 标题 | 正文 - 创建 issue（需配置 GITHUB_*）
/ghclose owner/name 编号 - 关闭 issue（需配置 GITHUB_*）
/ghcomment owner/name 编号 评论 - 评论 issue/PR（需配置 GITHUB_*）
/ghwatch owner/name [release|commit|issues|prs] - 订阅动态推送
/ghunwatch owner/name - 退订推送
/ghlist - 查看本会话订阅列表
未配置 GITHUB_* 时查询限流 60 次/小时，配置后 5000 次/小时

📝 FSM 表单
/form - 多步填写姓名和年龄

⏰ 提醒与推送
/remind 1h30m 喝水 - 定时提醒（支持 h/m/s 组合）
/reminds - 查看我的提醒
/remind_del 1 - 删除第 1 条提醒
提醒已持久化到 SQLite，重启不丢失
/subscribe - 订阅每日 09:00 推送
/unsubscribe - 退订推送
/digest 北京 上海 - 订阅每日 AI 早报（自动查天气+汇率）
/digest_off - 退订 AI 早报
/broadcast 内容 - 推送给所有订阅者（仅管理员）
/toolstats - AI 工具调用统计（仅管理员）

🛡 群管（需机器人有管理员权限，回复目标消息使用）
/ban - 封禁成员
/mute 10 - 禁言 10 分钟
/unmute - 解除禁言
/del - 删除被回复的消息

其他任何文本消息会被原样回显。"""


@router.message(CommandStart())
async def cmd_start(message: Message, state: FSMContext) -> None:
    await state.clear()
    name = html.escape(message.from_user.full_name) if message.from_user else "朋友"
    await message.answer(
        f"你好，<b>{name}</b>！我是 aiogram 演示机器人。\n"
        "发送 /help 查看全部命令，或点下面的菜单：",
        reply_markup=main_menu(),
    )


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    await message.answer(HELP_TEXT)


@router.message(Command("menu"))
async def cmd_menu(message: Message, state: FSMContext) -> None:
    await state.clear()
    await message.answer("主菜单：", reply_markup=main_menu())


@router.callback_query(F.data == "about")
async def cb_about(callback: CallbackQuery) -> None:
    await callback.message.edit_text(
        "aiogram 3.x 脚手架演示\n"
        "功能：基础命令 / AI 助手 / FSM 表单 / 定时提醒 / 群管 / 工具调用"
    )
    await callback.answer()


@router.message(StateFilter(None), F.text)
async def echo(message: Message) -> None:
    await message.answer(f"你说的是：{message.text}")
