import argparse
import asyncio
import logging

from aiohttp import web
from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.webhook.aiohttp_server import SimpleRequestHandler, setup_application

from config import (
    BOT_TOKEN,
    WEBAPP_HOST,
    WEBAPP_PORT,
    WEBHOOK_PATH,
    WEBHOOK_SECRET,
    WEBHOOK_URL,
)
from handlers import admin, ai, apis, basic, digest, extras, form, github, inline_mode, reminder
from middlewares.throttle import ThrottlingMiddleware
from services.scheduler import scheduler


async def run_polling(bot: Bot, dp: Dispatcher) -> None:
    await bot.delete_webhook(drop_pending_updates=True)
    await dp.start_polling(bot)


async def run_webhook(bot: Bot, dp: Dispatcher) -> None:
    if not WEBHOOK_URL:
        raise SystemExit("Webhook 模式需在 .env 配置 WEBHOOK_URL，如 https://bot.example.com")
    await bot.set_webhook(
        WEBHOOK_URL + WEBHOOK_PATH,
        secret_token=WEBHOOK_SECRET or None,
        drop_pending_updates=True,
        allowed_updates=dp.resolve_used_update_types(),
    )
    app = web.Application()
    SimpleRequestHandler(dispatcher=dp, bot=bot, secret_token=WEBHOOK_SECRET or None).register(
        app, path=WEBHOOK_PATH
    )
    setup_application(app, dp, bot=bot)

    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, host=WEBAPP_HOST, port=WEBAPP_PORT)
    await site.start()
    logging.info("Webhook server listening on %s:%s%s", WEBAPP_HOST, WEBAPP_PORT, WEBHOOK_PATH)
    await asyncio.Event().wait()  # 挂起，直到进程被终止


async def main() -> None:
    parser = argparse.ArgumentParser(description="Telegram bot (aiogram 3)")
    parser.add_argument(
        "--webhook", action="store_true", help="以 Webhook 模式运行（默认 Long Polling）"
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s - %(message)s",
    )
    if not BOT_TOKEN or "your-token" in BOT_TOKEN:
        raise SystemExit("请先复制 .env.example 为 .env，并填入 BotFather 给的 BOT_TOKEN")

    bot = Bot(token=BOT_TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    dp = Dispatcher(storage=MemoryStorage())
    dp.message.middleware(ThrottlingMiddleware())

    # 顺序重要：form/ai/digest/github/reminder/admin/apis/extras 在前，
    # basic 的回显兜底必须放最后；inline_mode 处理 inline_query 类型更新，互不影响
    dp.include_routers(
        form.router,
        ai.router,
        digest.router,
        github.router,
        reminder.router,
        admin.router,
        apis.router,
        extras.router,
        inline_mode.router,
        basic.router,
    )

    reminder.setup_reminder_jobs(bot)
    digest.setup_digest_jobs(bot)
    github.setup_gh_jobs(bot)
    scheduler.start()
    try:
        if args.webhook:
            await run_webhook(bot, dp)
        else:
            await run_polling(bot, dp)
    finally:
        scheduler.shutdown(wait=False)


if __name__ == "__main__":
    asyncio.run(main())
