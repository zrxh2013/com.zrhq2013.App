"""GitHub REST API 集成。

读操作无需鉴权（限流 60 次/小时）；在 .env 配置 GITHUB_USER/GITHUB_TOKEN 后
所有请求自动携带 Basic 鉴权（限额提升到 5000 次/小时），写操作（如创建 issue）
必须配置这两个变量。
"""

import base64
import html
from urllib.parse import quote

import aiohttp

from config import GITHUB_TOKEN, GITHUB_USER

API_BASE = "https://api.github.com"
API_VERSION = "2022-11-28"
TIMEOUT = aiohttp.ClientTimeout(total=15)
ISSUE_PAGE_SIZE = 10

# 订阅类型及其展示名
WATCH_KINDS = ("release", "commit", "issues", "prs")
KIND_LABELS = {
    "release": "新 Release",
    "commit": "新提交",
    "issues": "新 open issue",
    "prs": "新 open PR",
}


class GitHubError(Exception):
    """GitHub API 异常，文案可直接展示给用户；status 为 HTTP 状态码（可无）。"""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def parse_repo(text: str) -> tuple[str, str]:
    """解析 owner/name 或 GitHub 仓库链接，返回 (owner, name)；非法输入抛 ValueError。"""
    s = text.strip().rstrip("/").removesuffix(".git")
    if "github.com" in s:
        s = s.split("github.com", 1)[1].lstrip(":/")
    parts = [p for p in s.split("/") if p]
    if len(parts) != 2:
        raise ValueError("格式应为 owner/name，或直接粘贴仓库链接")
    return parts[0], parts[1]


def _headers(*, write: bool = False) -> dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
    }
    if GITHUB_USER and GITHUB_TOKEN:
        cred = base64.b64encode(f"{GITHUB_USER}:{GITHUB_TOKEN}".encode()).decode()
        headers["Authorization"] = f"Basic {cred}"
    elif write:
        raise GitHubError(
            "未配置 GITHUB_USER / GITHUB_TOKEN，无法执行写操作（见 .env.example）"
        )
    return headers


async def _raise_for_status(resp: aiohttp.ClientResponse, action: str) -> None:
    if resp.status in (200, 201):
        return
    if resp.status == 404:
        raise GitHubError(f"{action}失败：仓库或资源不存在（404）", 404)
    if resp.status == 403:
        raise GitHubError(
            f"{action}失败：被 GitHub 拒绝（403），可能是限流（未鉴权 60 次/小时）或无权限",
            403,
        )
    if resp.status == 409:
        raise GitHubError(f"{action}失败：仓库为空或暂无数据（409）", 409)
    if resp.status == 422:
        raise GitHubError(f"{action}失败：参数被拒绝（422），检查输入是否合法", 422)
    raise GitHubError(f"{action}失败：GitHub 返回 {resp.status}", resp.status)


def _repos_path(repo: str, suffix: str = "") -> str:
    owner, name = repo.split("/", 1)
    return f"/repos/{quote(owner, safe='')}/{quote(name, safe='')}{suffix}"


async def _get_json(path: str, params: dict | None = None) -> dict | list:
    async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
        async with session.get(API_BASE + path, params=params, headers=_headers()) as resp:
            await _raise_for_status(resp, "查询")
            return await resp.json()


async def _post_json(path: str, payload: dict) -> dict:
    async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
        async with session.post(API_BASE + path, json=payload, headers=_headers(write=True)) as resp:
            await _raise_for_status(resp, "提交")
            return await resp.json()


async def _patch_json(path: str, payload: dict) -> dict:
    async with aiohttp.ClientSession(timeout=TIMEOUT) as session:
        async with session.patch(API_BASE + path, json=payload, headers=_headers(write=True)) as resp:
            await _raise_for_status(resp, "操作")
            return await resp.json()


def _fmt_repo(data: dict, release: dict | None) -> str:
    license_id = (data.get("license") or {}).get("spdx_id") or "无"
    lines = [
        f"📦 <b>{html.escape(data['full_name'])}</b>",
        html.escape(data.get("description") or "（无描述）"),
        "",
        f"⭐ {data['stargazers_count']}　🍴 {data['forks_count']}　"
        f"❗ {data['open_issues_count']}（含 PR）",
        f"🗣 语言：{data.get('language') or '未知'}　License：{license_id}",
        f"🌿 默认分支：{data.get('default_branch') or '-'}",
    ]
    if release:
        published = (release.get("published_at") or "")[:10]
        lines.append(f"🚀 最新 Release：{release.get('tag_name', '-')}（{published}）")
    else:
        lines.append("🚀 暂无 Release")
    lines.append(f"🔗 {data['html_url']}")
    return "\n".join(lines)


async def get_repo_summary(owner: str, name: str) -> str:
    data = await _get_json(_repos_path(f"{owner}/{name}"))
    try:
        release = await _get_json(_repos_path(f"{owner}/{name}", "/releases/latest"))
    except GitHubError:
        release = None  # 没有 release 等情况降级为“暂无”
    return _fmt_repo(data, release)


def _fmt_issues(full_name: str, issues: list[dict]) -> str:
    lines = [f"❗ <b>{html.escape(full_name)}</b> 最近的 open issue："]
    # GitHub 的 issues 接口会把 PR 混进来，过滤掉
    real = [i for i in issues if "pull_request" not in i]
    if not real:
        lines.append("（没有 open 的 issue）")
    for issue in real:
        user = html.escape((issue.get("user") or {}).get("login") or "-")
        created = (issue.get("created_at") or "")[:10]
        lines.append(
            f"• #{issue['number']} {html.escape(issue['title'])}\n　 @{user} · {created}"
        )
    return "\n".join(lines)


async def get_recent_issues(owner: str, name: str) -> str:
    path = _repos_path(f"{owner}/{name}", "/issues")
    data = await _get_json(path, {"state": "open", "per_page": ISSUE_PAGE_SIZE, "sort": "created"})
    issues = data if isinstance(data, list) else []
    return _fmt_issues(f"{owner}/{name}", issues)


def _fmt_pulls(full_name: str, pulls: list[dict]) -> str:
    lines = [f"🔀 <b>{html.escape(full_name)}</b> 最近的 open PR："]
    if not pulls:
        lines.append("（没有 open 的 PR）")
    for pr in pulls:
        user = html.escape((pr.get("user") or {}).get("login") or "-")
        head = (pr.get("head") or {}).get("ref") or "-"
        created = (pr.get("created_at") or "")[:10]
        lines.append(
            f"• #{pr['number']} {html.escape(pr['title'])}\n　 @{user} · {head} · {created}"
        )
    return "\n".join(lines)


async def get_recent_pulls(owner: str, name: str) -> str:
    path = _repos_path(f"{owner}/{name}", "/pulls")
    data = await _get_json(
        path,
        {"state": "open", "per_page": ISSUE_PAGE_SIZE, "sort": "created", "direction": "desc"},
    )
    pulls = data if isinstance(data, list) else []
    return _fmt_pulls(f"{owner}/{name}", pulls)


async def create_issue(owner: str, name: str, title: str, body: str) -> tuple[int, str]:
    payload = {"title": title, "body": body} if body else {"title": title}
    data = await _post_json(_repos_path(f"{owner}/{name}", "/issues"), payload)
    return data["number"], data["html_url"]


async def close_issue(owner: str, name: str, number: int) -> str:
    data = await _patch_json(
        _repos_path(f"{owner}/{name}", f"/issues/{number}"), {"state": "closed"}
    )
    return data.get("state", "closed")


async def comment_issue(owner: str, name: str, number: int, body: str) -> str:
    data = await _post_json(
        _repos_path(f"{owner}/{name}", f"/issues/{number}/comments"), {"body": body}
    )
    return data["html_url"]


async def fetch_watch_key(repo: str, kind: str) -> str:
    """按订阅类型取仓库活动标识，作为轮询对比的基线。"""
    if kind == "release":
        try:
            release = await _get_json(_repos_path(repo, "/releases/latest"))
        except GitHubError as e:
            if e.status != 404:
                raise
            release = None
        tag = release.get("tag_name") if isinstance(release, dict) else None
        return f"release:{tag}" if tag else "release:none"
    if kind == "commit":
        commits = await _get_json(_repos_path(repo, "/commits"), {"per_page": 1})
        if not isinstance(commits, list) or not commits:
            raise GitHubError("仓库暂无提交")
        return f"commit:{commits[0]['sha']}"
    if kind == "issues":
        data = await _get_json(
            _repos_path(repo, "/issues"),
            {"state": "open", "per_page": ISSUE_PAGE_SIZE, "sort": "created"},
        )
        # issues 接口会混入 PR，过滤后取最新编号；没有则记 0，出现第一个即触发推送
        issues = (
            [i for i in data if isinstance(i, dict) and "pull_request" not in i]
            if isinstance(data, list)
            else []
        )
        return f"issues:{issues[0]['number'] if issues else 0}"
    if kind == "prs":
        data = await _get_json(
            _repos_path(repo, "/pulls"),
            {"state": "open", "per_page": 1, "sort": "created", "direction": "desc"},
        )
        pulls = data if isinstance(data, list) else []
        return f"prs:{pulls[0]['number'] if pulls else 0}"
    raise GitHubError(f"不支持的订阅类型：{kind}")


def diff_watch_key(old_key: str, new_key: str) -> str | None:
    """对比新旧活动标识，返回变更描述（HTML 片段）；无变化返回 None。"""
    if old_key == new_key:
        return None
    kind, _, value = new_key.partition(":")
    if kind == "release":
        return f"🚀 发布了新 Release：<b>{html.escape(value)}</b>"
    if kind == "commit":
        return f"🆕 有新提交：<code>{html.escape(value[:7])}</code>"
    if kind == "issues":
        return f"❗ 有新 open issue：#{html.escape(value)}"
    if kind == "prs":
        return f"🔀 有新 PR：#{html.escape(value)}"
    return "🔔 仓库有新的动态"


def _fmt_user(data: dict) -> str:
    name = html.escape(data.get("name") or data["login"])
    lines = [f"👤 <b>{name}</b>（@{html.escape(data['login'])}）"]
    if data.get("bio"):
        lines.append(html.escape(data["bio"]))
    lines.append("")
    lines.append(
        f"📦 公开仓库 {data.get('public_repos', 0)}　"
        f"👥 关注者 {data.get('followers', 0)}　关注 {data.get('following', 0)}"
    )
    if data.get("company"):
        lines.append(f"🏢 {html.escape(data['company'])}")
    if data.get("location"):
        lines.append(f"📍 {html.escape(data['location'])}")
    if data.get("blog"):
        lines.append(f"🔗 {html.escape(data['blog'])}")
    lines.append(f"🗓 加入于 {(data.get('created_at') or '')[:10]}")
    lines.append(f"🔗 {data['html_url']}")
    return "\n".join(lines)


async def get_user_summary(username: str) -> str:
    data = await _get_json(f"/users/{quote(username, safe='')}")
    return _fmt_user(data)
