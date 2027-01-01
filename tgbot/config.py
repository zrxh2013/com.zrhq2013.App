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

# OpenAI 兼容 LLM 配置（DeepSeek / 通义 / Kimi / OpenAI 等）
LLM_API_BASE = os.getenv("LLM_API_BASE", "")
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "gpt-4o-mini")
LLM_SYSTEM_PROMPT = os.getenv(
    "LLM_SYSTEM_PROMPT", "你是 Telegram 群里的 AI 助手，回答简洁准确。"
)

# 每日 AI 早报推送时间（默认 08:30，Asia/Shanghai）
DIGEST_HOUR = int(os.getenv("DIGEST_HOUR", "8"))
DIGEST_MINUTE = int(os.getenv("DIGEST_MINUTE", "30"))
