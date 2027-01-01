import html
import logging

from aiogram import Bot, Router
from aiogram.filters import Command
from aiogram.types import Message

from config import GH_WATCH_INTERVAL_MINUTES
from services import database
from services.github import (
    GitHubError,
    create_issue,
    diff_watch_key,
    fetch_watch_key,
    get_recent_issues,
    get_repo_summary,
    parse_repo,
)
from services.scheduler import scheduler

router = Router(name="github")

GH_USAGE = (
    "用法：\n"
    "/gh repo owner/name — 仓库摘要（star/fork/最新 Release）\n"
    "/gh issues owner/name — 最近的 open issue\n"
    "仓库参数也支持直接粘贴 GitHub 链接"
)


async def _parse_repo_arg(message: Message, raw: str) -> tuple[str, str] | None:
    """解析仓库参数，失败时回复错误并返回 None。"""
    token = raw.split()[0] if raw.strip() else ""
    try:
        return parse_repo(token)
    except ValueError as e:
        await message.answer(f"仓库参数不对：{e}")
        return None


@router.message(Command("gh"))
async def cmd_gh(message: Message) -> None:
    parts = (message.text or "").split(maxsplit=2)
    if len(parts) < 3:
        await message.answer(GH_USAGE)
        return
    sub, arg = parts[1].lower(), parts[2]
    parsed = await _parse_repo_arg(message, arg)
    if parsed is None:
        return
    owner, name = parsed
    try:
        if sub in ("repo", "仓库"):
            text = await get_repo_summary(owner, name)
        elif sub in ("issues", "issue"):
            text = await get_recent_issues(owner, name)
        else:
            await message.answer(GH_USAGE)
            return
    except GitHubError as e:
        await message.answer(f"GitHub 查询失败：{e}")
        return
    await message.answer(text)


@router.message(Command("ghnew"))
async def cmd_ghnew(message: Message) -> None:
    raw = (message.text or "").partition(" ")[2].strip()
    repo_token, _, rest = raw.partition(" ")
    rest = rest.strip()
    if not repo_token or not rest:
        await message.answer(
            "用法：/ghnew owner/name 标题 | 正文\n"
            "创建 issue 需先在 .env 配置 GITHUB_USER / GITHUB_TOKEN"
        )
        return
    parsed = await _parse_repo_arg(message, repo_token)
    if parsed is None:
        return
    owner, name = parsed
    title, _, body = rest.partition("|")
    title, body = title.strip(), body.strip()
    if not title:
        await message.answer("issue 标题不能为空。")
        return
    try:
        number, url = await create_issue(owner, name, title, body)
    except GitHubError as e:
        await message.answer(f"创建 issue 失败：{e}")
        return
    await message.answer(f"✅ Issue #{number} 已创建：{url}")


@router.message(Command("ghwatch"))
async def cmd_ghwatch(message: Message) -> None:
    raw = (message.text or "").partition(" ")[2]
    parsed = await _parse_repo_arg(message, raw)
    if parsed is None:
        return
    owner, name = parsed
    repo = f"{owner}/{name}"
    try:
        key = await fetch_watch_key(repo)
    except GitHubError as e:
        await message.answer(f"订阅失败：{e}")
        return
    database.add_gh_watch(message.chat.id, repo, key)
    baseline = "最新 Release" if key.startswith("release:") else "默认分支最新提交"
    await message.answer(
        f"👀 已订阅 <b>{html.escape(repo)}</b> 的动态，"
        f"每 {GH_WATCH_INTERVAL_MINUTES} 分钟检查一次\n"
        f"当前基线：{baseline}\n退订：/ghunwatch {repo}"
    )


@router.message(Command("ghunwatch"))
async def cmd_ghunwatch(message: Message) -> None:
    raw = (message.text or "").partition(" ")[2]
    parsed = await _parse_repo_arg(message, raw)
    if parsed is None:
        return
    repo = "/".join(parsed)
    if database.remove_gh_watch(message.chat.id, repo):
        await message.answer(f"已退订 {html.escape(repo)} 的动态推送。")
    else:
        await message.answer(f"本会话没有订阅 {html.escape(repo)}。/ghlist 查看订阅列表")


@router.message(Command("ghlist"))
async def cmd_ghlist(message: Message) -> None:
    rows = database.list_gh_watches(message.chat.id)
    if not rows:
        await message.answer("本会话还没有订阅任何仓库。/ghwatch owner/name 开始订阅")
        return
    lines = ["👀 本会话订阅的仓库："]
    lines += [f"• {html.escape(row['repo'])}" for row in rows]
    await message.answer("\n".join(lines))


async def run_gh_watch_for_all(bot: Bot) -> None:
    """轮询所有订阅：仓库出现新 Release / 新提交时推送。"""
    log = logging.getLogger(__name__)
    for row in database.all_gh_watches():
        chat_id, repo, old_key = row["chat_id"], row["repo"], row["last_key"]
        try:
            new_key = await fetch_watch_key(repo)
        except GitHubError as e:
            log.warning("GitHub 动态检查失败 repo=%s：%s", repo, e)
            continue
        change = diff_watch_key(old_key, new_key)
        if change is None:
            continue
        database.update_gh_watch_last_key(chat_id, repo, new_key)
        try:
            await bot.send_message(chat_id, f"👀 <b>{html.escape(repo)}</b> 更新\n{change}")
        except Exception:
            log.warning("GitHub 动态推送失败 chat_id=%s repo=%s", chat_id, repo, exc_info=True)


def setup_gh_jobs(bot: Bot) -> None:
    """在 bot.py 中调用：注册 GitHub 仓库动态轮询任务。"""
    scheduler.add_job(
        run_gh_watch_for_all,
        "interval",
        minutes=GH_WATCH_INTERVAL_MINUTES,
        args=[bot],
    )
