import json
from pathlib import Path

SUBSCRIBERS_FILE = Path("data/subscribers.json")

# 简单的 JSON 文件存储；数据量大时可无缝换成 Redis/数据库
_subscribers: set[int] = set()


def load_subscribers() -> set[int]:
    if SUBSCRIBERS_FILE.exists():
        _subscribers.update(json.loads(SUBSCRIBERS_FILE.read_text()))
    return _subscribers


def save_subscribers() -> None:
    SUBSCRIBERS_FILE.parent.mkdir(parents=True, exist_ok=True)
    SUBSCRIBERS_FILE.write_text(json.dumps(sorted(_subscribers)))


def add_subscriber(chat_id: int) -> None:
    _subscribers.add(chat_id)
    save_subscribers()


def remove_subscriber(chat_id: int) -> None:
    _subscribers.discard(chat_id)
    save_subscribers()


def all_subscribers() -> set[int]:
    return set(_subscribers)
