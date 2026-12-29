import asyncio
import logging

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.fsm.storage.memory import MemoryStorage

from config import BOT_TOKEN
from handlers import admin, basic, form, reminder
from services.scheduler import scheduler


async def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s - %(message)s",
    )
    if not BOT_TOKEN or "your-token" in BOT_TOKEN:
        raise SystemExit("请先复制 .env.example 为 .env，并填入 BotFather 给的 BOT_TOKEN")

    bot = Bot(token=BOT_TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    dp = Dispatcher(storage=MemoryStorage())

    # 顺序重要：form/reminder/admin 在前，basic 的回显兜底必须放最后
    dp.include_routers(form.router, reminder.router, admin.router, basic.router)

    reminder.setup_reminder_jobs(bot)
    scheduler.start()
    try:
        await bot.delete_webhook(drop_pending_updates=True)
        await dp.start_polling(bot)
    finally:
        scheduler.shutdown(wait=False)


if __name__ == "__main__":
    asyncio.run(main())
