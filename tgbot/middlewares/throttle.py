import time
from typing import Any, Awaitable, Callable

from aiogram import BaseMiddleware
from aiogram.types import Message


class ThrottlingMiddleware(BaseMiddleware):
    """每个用户 interval 秒内只放行第一条消息，其余静默丢弃。"""

    def __init__(self, interval: float = 1.5) -> None:
        self.interval = interval
        self._last_seen: dict[int, float] = {}

    async def __call__(
        self,
        handler: Callable[[Message, dict[str, Any]], Awaitable[Any]],
        event: Message,
        data: dict[str, Any],
    ) -> Any:
        user_id = event.from_user.id if event.from_user else 0
        now = time.monotonic()
        if now - self._last_seen.get(user_id, 0.0) < self.interval:
            return None
        self._last_seen[user_id] = now
        return await handler(event, data)
