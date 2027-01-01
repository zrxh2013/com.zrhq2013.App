import html
import logging

from aiogram import Bot, Router
from aiogram.filters import Command
from aiogram.types import Message

from config import GH_WATCH_INTERVAL_MINUTES
from services import database
from services.github import (
    KIND_LABELS,
    WATCH_KINDS,
    GitHubError,
    close_issue,
    comment_issue,
    create_issue,
    diff_watch_key,
    fetch_watch_key,
    get_recent_issues,
    get_recent_pulls,
    get_repo_summary,
    get_user_summary,
    parse_repo,
)
from services.scheduler import scheduler

router = Router(name="github")

GH_USAGE = (
    "用法：\n"
    "/gh repo owner/name — 仓库摘要（star/fork/最新 Release）\n"
    "/gh issues owner/name — 最近的 open issue\n"
    "/gh prs owner/name — 最近的 open PR\n"
    "/gh user 用户名 — 用户概览\n"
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
    sub, arg = parts[1].lower(), parts[2].strip()
    if sub in ("user", "用户"):
        username = arg.split()[0].lstrip("@") if arg else ""
        if not username:
            await message.answer("用法：/gh user 用户名")
            return
        try:
            text = await get_user_summary(username)
        except GitHubError as e:
            await message.answer(f"GitHub 查询失败：{e}")
            return
        await message.answer(text)
        return
    parsed = await _parse_repo_arg(message, arg)
    if parsed is None:
        return
    owner, name = parsed
    try:
        if sub in ("repo", "仓库"):
            text = await get_repo_summary(owner, name)
        elif sub in ("issues", "issue"):
            text = await get_recent_issues(owner, name)
        elif sub in ("prs", "pr"):
            text = await get_recent_pulls(owner, name)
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


async def _parse_number(message: Message, token: str) -> int | None:
    token = token.lstrip("#")
    if not token.isdigit() or int(token) <= 0:
        await message.answer("编号需为正整数（可带 # 前缀）。")
        return None
    return int(token)


@router.message(Command("ghclose"))
async def cmd_ghclose(message: Message) -> None:
    raw = (message.text or "").partition(" ")[2].strip()
    repo_token, _, rest = raw.partition(" ")
    tokens = rest.split()
    if not repo_token or not tokens:
        await message.answer(
            "用法：/ghclose owner/name 编号\n"
            "需先在 .env 配置 GITHUB_USER / GITHUB_TOKEN"
        )
        return
    parsed = await _parse_repo_arg(message, repo_token)
    if parsed is None:
        return
    number = await _parse_number(message, tokens[0])
    if number is None:
        return
    owner, name = parsed
    try:
        await close_issue(owner, name, number)
    except GitHubError as e:
        await message.answer(f"关闭 issue 失败：{e}")
        return
    await message.answer(f"✅ Issue #{number} 已关闭")


@router.message(Command("ghcomment"))
async def cmd_ghcomment(message: Message) -> None:
    raw = (message.text or "").partition(" ")[2].strip()
    repo_token, _, rest = raw.partition(" ")
    rest = rest.strip()
    if not repo_token or not rest:
        await message.answer(
            "用法：/ghcomment owner/name 编号 评论内容\n"
            "需先在 .env 配置 GITHUB_USER / GITHUB_TOKEN"
        )
        return
    number_token, _, comment = rest.partition(" ")
    comment = comment.strip()
    parsed = await _parse_repo_arg(message, repo_token)
    if parsed is None:
        return
    number = await _parse_number(message, number_token)
    if number is None:
        return
    if not comment:
        await message.answer("评论内容不能为空。")
        return
    owner, name = parsed
    try:
        url = await comment_issue(owner, name, number, comment)
    except GitHubError as e:
        await message.answer(f"发表评论失败：{e}")
        return
    await message.answer(f"💬 评论已发布：{url}")


@router.message(Command("ghwatch"))
async def cmd_ghwatch(message: Message) -> None:
    tokens = (message.text or "").partition(" ")[2].split()
    if not tokens:
        await message.answer(
            "用法：/ghwatch owner/name [release|commit|issues|prs]\n"
            "分别推送：新 Release / 新提交 / 新 open issue / 新 open PR，缺省 release"
        )
        return
    kind = tokens[1].lower() if len(tokens) > 1 else "release"
    if kind not in WATCH_KINDS:
        await message.answer(
            f"订阅类型不支持：{html.escape(kind)}\n可选：{' | '.join(WATCH_KINDS)}"
        )
        return
    parsed = await _parse_repo_arg(message, tokens[0])
    if parsed is None:
        return
    owner, name = parsed
    repo = f"{owner}/{name}"
    try:
        key = await fetch_watch_key(repo, kind)
    except GitHubError as e:
        await message.answer(f"订阅失败：{e}")
        return
    database.add_gh_watch(message.chat.id, repo, kind, key)
    await message.answer(
        f"👀 已订阅 <b>{html.escape(repo)}</b> 的「{KIND_LABELS[kind]}」推送，"
        f"每 {GH_WATCH_INTERVAL_MINUTES} 分钟检查一次\n退订：/ghunwatch {repo}"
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
    lines += [f"• {html.escape(row['repo'])}（{row['kind']}）" for row in rows]
    await message.answer("\n".join(lines))


async def run_gh_watch_for_all(bot: Bot) -> None:
    """轮询所有订阅：出现新 Release / 新提交 / 新 issue / 新 PR 时推送。"""
    log = logging.getLogger(__name__)
    for row in database.all_gh_watches():
        chat_id, repo, kind, old_key = (
            row["chat_id"],
            row["repo"],
            row["kind"],
            row["last_key"],
        )
        try:
            new_key = await fetch_watch_key(repo, kind)
        except GitHubError as e:
            log.warning("GitHub 动态检查失败 repo=%s kind=%s：%s", repo, kind, e)
            continue
        change = diff_watch_key(old_key, new_key)
        if change is None:
            continue
        database.update_gh_watch_last_key(chat_id, repo, kind, new_key)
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
