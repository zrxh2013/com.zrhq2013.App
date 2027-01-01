import base64

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

import services.github as gh
from services.github import GitHubError, diff_watch_key, parse_repo


def test_parse_repo_basic():
    assert parse_repo("python/cpython") == ("python", "cpython")
    assert parse_repo("  python/cpython ") == ("python", "cpython")


def test_parse_repo_url_and_ssh():
    assert parse_repo("https://github.com/tiangolo/fastapi") == ("tiangolo", "fastapi")
    assert parse_repo("https://github.com/tiangolo/fastapi/") == ("tiangolo", "fastapi")
    assert parse_repo("https://github.com/tiangolo/fastapi.git") == ("tiangolo", "fastapi")
    assert parse_repo("git@github.com:tiangolo/fastapi.git") == ("tiangolo", "fastapi")


@pytest.mark.parametrize(
    "bad", ["", "just-a-name", "a/b/c", "https://github.com/a/b/issues/1"]
)
def test_parse_repo_invalid(bad):
    with pytest.raises(ValueError):
        parse_repo(bad)


def test_diff_watch_key_no_change():
    assert diff_watch_key("release:v1.0", "release:v1.0") is None
    assert diff_watch_key("commit:abc", "commit:abc") is None


def test_diff_watch_key_new_release():
    msg = diff_watch_key("release:v1.0", "release:v2.0")
    assert msg is not None
    assert "v2.0" in msg


def test_diff_watch_key_new_commit_truncates_sha():
    msg = diff_watch_key("commit:old", "commit:abcdef1234567")
    assert msg is not None
    assert "abcdef1" in msg
    # 只展示 7 位短 sha
    assert "abcdef1234567" not in msg


def test_diff_watch_key_kind_switch():
    # 基线从 commit 换成 release（或反向）也视为变化
    assert diff_watch_key("commit:abc", "release:v1.0") is not None
    assert diff_watch_key("release:v1.0", "commit:abcdef1") is not None


def test_diff_watch_key_issue_and_pr():
    assert diff_watch_key("issues:0", "issues:12").endswith("#12")
    assert diff_watch_key("prs:0", "prs:7").endswith("#7")
    assert diff_watch_key("issues:12", "issues:12") is None


# ---- 用本地 aiohttp 测试服务器离线验证 HTTP 客户端链路 ----

REPO_JSON = {
    "full_name": "o/n",
    "description": "desc <b>",
    "stargazers_count": 1,
    "forks_count": 2,
    "open_issues_count": 3,
    "language": "Python",
    "license": {"spdx_id": "MIT"},
    "default_branch": "main",
    "html_url": "https://github.com/o/n",
}


async def _start_server(routes: dict[str, object]) -> TestServer:
    app = web.Application()
    for path, payload in routes.items():
        status = 200
        body = payload
        if isinstance(payload, tuple):
            status, body = payload

        def make_handler(body=body, status=status):
            async def handler(request):
                return web.json_response(body, status=status)

            return handler

        app.router.add_get(path, make_handler())
    server = TestServer(app)
    await server.start_server()
    return server


async def test_client_read_paths(monkeypatch):
    server = await _start_server(
        {
            "/repos/o/n": REPO_JSON,
            "/repos/o/n/releases/latest": (200, {"tag_name": "v1.0", "published_at": "2024-01-01T00:00:00Z"}),
            "/repos/o/n/issues": [
                {"number": 1, "title": "bug <x>", "user": {"login": "u"}, "created_at": "2024-01-02T00:00:00Z"},
                {"number": 2, "title": "pr", "user": {"login": "u"}, "created_at": "2024-01-03T00:00:00Z", "pull_request": {}},
            ],
        }
    )
    monkeypatch.setattr(gh, "API_BASE", str(server.make_url("")))
    try:
        summary = await gh.get_repo_summary("o", "n")
        assert "o/n" in summary and "v1.0" in summary
        assert "&lt;b&gt;" in summary  # 描述做了 HTML 转义
        assert "MIT" in summary

        issues_text = await gh.get_recent_issues("o", "n")
        assert "#1" in issues_text and "bug &lt;x&gt;" in issues_text
        assert "#2" not in issues_text  # PR 已被过滤

        assert await gh.fetch_watch_key("o/n", "release") == "release:v1.0"
    finally:
        await server.close()


async def test_client_release_fallback_and_errors(monkeypatch):
    server = await _start_server(
        {
            "/repos/o/n/releases/latest": (404, {"message": "Not Found"}),
            "/repos/o/n/commits": [{"sha": "abcdef1234567"}],
            "/repos/ghost/nope": (404, {"message": "Not Found"}),
        }
    )
    monkeypatch.setattr(gh, "API_BASE", str(server.make_url("")))
    try:
        # release 类型无 release 时基线记为 none，出现第一个 release 即推送
        assert await gh.fetch_watch_key("o/n", "release") == "release:none"
        # commit 类型取默认分支最新提交
        assert await gh.fetch_watch_key("o/n", "commit") == "commit:abcdef1234567"
        # 不支持的类型直接报错
        with pytest.raises(GitHubError):
            await gh.fetch_watch_key("o/n", "bogus")

        with pytest.raises(GitHubError) as exc_info:
            await gh.get_repo_summary("ghost", "nope")
        assert exc_info.value.status == 404
        assert "404" in str(exc_info.value)
    finally:
        await server.close()


async def test_client_write_requires_creds_and_sends_basic_auth(monkeypatch):
    # 未配置凭据：写操作在任何 HTTP 请求前就报错
    monkeypatch.setattr(gh, "GITHUB_USER", "")
    monkeypatch.setattr(gh, "GITHUB_TOKEN", "")
    with pytest.raises(GitHubError) as exc_info:
        await gh.create_issue("o", "n", "t", "b")
    assert "GITHUB_USER" in str(exc_info.value)

    # 配置凭据：POST 携带 Basic 鉴权头，成功返回编号和链接
    seen_auth = {}

    async def handler(request):
        seen_auth["value"] = request.headers.get("Authorization")
        return web.json_response({"number": 5, "html_url": "https://github.com/o/n/issues/5"})

    app = web.Application()
    app.router.add_post("/repos/o/n/issues", handler)
    server = TestServer(app)
    await server.start_server()
    monkeypatch.setattr(gh, "API_BASE", str(server.make_url("")))
    monkeypatch.setattr(gh, "GITHUB_USER", "u")
    monkeypatch.setattr(gh, "GITHUB_TOKEN", "t")
    try:
        number, url = await gh.create_issue("o", "n", "标题", "正文")
        assert (number, url) == (5, "https://github.com/o/n/issues/5")
        expected = "Basic " + base64.b64encode(b"u:t").decode()
        assert seen_auth["value"] == expected
    finally:
        await server.close()


async def test_watch_kinds_issue_and_pr(monkeypatch):
    server = await _start_server(
        {
            # issues 接口按时间倒序时 PR 可能排在最前，需过滤后取最新 issue
            "/repos/o/n/issues": [
                {"number": 2, "title": "pr", "user": {"login": "u"}, "created_at": "2024-01-03T00:00:00Z", "pull_request": {}},
                {"number": 1, "title": "bug", "user": {"login": "u"}, "created_at": "2024-01-02T00:00:00Z"},
            ],
            "/repos/o/n/pulls": [
                {"number": 7, "title": "feat", "user": {"login": "u"}, "created_at": "2024-01-04T00:00:00Z", "head": {"ref": "feat"}}
            ],
            "/repos/e/e/issues": [],
            "/repos/e/e/pulls": [],
        }
    )
    monkeypatch.setattr(gh, "API_BASE", str(server.make_url("")))
    try:
        assert await gh.fetch_watch_key("o/n", "issues") == "issues:1"
        assert await gh.fetch_watch_key("o/n", "prs") == "prs:7"
        # 没有任何 issue/PR 时基线记为 0，出现第一个即触发推送
        assert await gh.fetch_watch_key("e/e", "issues") == "issues:0"
        assert await gh.fetch_watch_key("e/e", "prs") == "prs:0"
    finally:
        await server.close()


async def test_close_and_comment_issue(monkeypatch):
    seen = {}

    async def patch_handler(request):
        seen["patch_auth"] = request.headers.get("Authorization")
        seen["patch_body"] = await request.json()
        return web.json_response({"state": "closed"})

    async def comment_handler(request):
        seen["comment_auth"] = request.headers.get("Authorization")
        seen["comment_body"] = await request.json()
        return web.json_response(
            {"html_url": "https://github.com/o/n/issues/5#issuecomment-1"}, status=201
        )

    app = web.Application()
    app.router.add_patch("/repos/o/n/issues/5", patch_handler)
    app.router.add_post("/repos/o/n/issues/5/comments", comment_handler)
    server = TestServer(app)
    await server.start_server()
    monkeypatch.setattr(gh, "API_BASE", str(server.make_url("")))
    monkeypatch.setattr(gh, "GITHUB_USER", "u")
    monkeypatch.setattr(gh, "GITHUB_TOKEN", "t")
    try:
        assert await gh.close_issue("o", "n", 5) == "closed"
        assert seen["patch_body"] == {"state": "closed"}
        assert seen["patch_auth"].startswith("Basic ")

        url = await gh.comment_issue("o", "n", 5, "已修复，见 #4")
        assert url.endswith("#issuecomment-1")
        assert seen["comment_body"] == {"body": "已修复，见 #4"}
        assert seen["comment_auth"].startswith("Basic ")
    finally:
        await server.close()


async def test_user_summary(monkeypatch):
    server = await _start_server(
        {
            "/users/octo": {
                "login": "octo",
                "name": "Octo <b>",
                "bio": "hello",
                "public_repos": 9,
                "followers": 100,
                "following": 10,
                "created_at": "2011-01-01T00:00:00Z",
                "html_url": "https://github.com/octo",
            },
        }
    )
    monkeypatch.setattr(gh, "API_BASE", str(server.make_url("")))
    try:
        text = await gh.get_user_summary("octo")
        assert "@octo" in text and "Octo &lt;b&gt;" in text  # 姓名做了 HTML 转义
        assert "公开仓库 9" in text and "关注者 100" in text
    finally:
        await server.close()
