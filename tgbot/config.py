import os

from dotenv import load_dotenv

load_dotenv()

BOT_TOKEN = os.getenv("BOT_TOKEN", "")

# 管理员用户 id 列表，逗号分隔（兼容旧的 ADMIN_CHAT_ID）
_raw_admins = os.getenv("ADMIN_IDS") or os.getenv("ADMIN_CHAT_ID") or ""
ADMIN_IDS = {int(x) for x in _raw_admins.split(",") if x.strip().isdigit()}

# Webhook 模式（python bot.py --webhook）
WEBHOOK_URL = os.getenv("WEBHOOK_URL", "")  # 如 https://bot.example.com（不带路径）
WEBHOOK_PATH = os.getenv("WEBHOOK_PATH", "/webhook")
WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET", "")  # 可选，1-256 位 A-Za-z0-9_-
WEBAPP_HOST = os.getenv("WEBAPP_HOST", "0.0.0.0")
WEBAPP_PORT = int(os.getenv("WEBAPP_PORT", "8080"))
