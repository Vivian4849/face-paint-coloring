#!/usr/bin/env python3
"""
一键发布到 GitHub Pages（不依赖 git push，走 GitHub REST API）。

为什么不用 git push：本机所处网络对 github.com 的 git 通道做了代理拦截
（返回 502 / server closed），但 api.github.com 是通的。本脚本因此改用
Git Data API 提交，效果与 git push 完全一致。

准备：
    1. 在 https://github.com/settings/tokens 生成 token，勾选 repo 权限
       （如果要让 GitHub Actions 自动构建，还要勾 workflow）。
    2. 把 token 存到项目根目录的 .gh_token 文件（已在 .gitignore 里，不会提交），
       或临时设置环境变量 GH_TOKEN。

用法：
    python scripts/publish.py                 # 构建 dist 并发布 main + gh-pages
    python scripts/publish.py --no-build      # 用现有 dist 发布
    python scripts/publish.py --pages         # 顺带开启/更新 GitHub Pages

之后手机/电脑访问：
    https://<用户名>.github.io/<仓库名>/
"""
import argparse
import base64
import json
import mimetypes
import os
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER = "Vivian4849"
REPO = "face-paint-coloring"
API = "https://api.github.com"
EXCLUDE_TOP = {"node_modules", "dist", ".git", ".vscode", "_tmp_assets"}


def token():
    t = os.environ.get("GH_TOKEN", "").strip()
    if t:
        return t
    p = os.path.join(ROOT, ".gh_token")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            t = f.read().strip()
        if t:
            return t
    sys.exit("缺少 token：请把 token 写进 .gh_token 或设置环境变量 GH_TOKEN")


TOKEN = token()


def call(method, path, payload=None, ok=(200, 201, 204)):
    url = API + path
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    if data:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            body = r.read()
            return r.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        if e.code in ok:
            return e.code, (json.loads(body) if body else None)
        print("API 失败 %s %s -> %s\n%s" % (method, path, e.code, body[:600]))
        raise


def iter_source_files():
    """main 分支内容 = git 已跟踪的文件（排除 node_modules / dist / .git）。"""
    try:
        out = subprocess.run(["git", "-c", "core.quotepath=false", "ls-files"],
                             cwd=ROOT, capture_output=True,
                             text=True, check=True).stdout
        files = [l for l in out.splitlines() if l.strip()]
        if files:
            return files
    except Exception:
        pass
    files = []
    for base, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in EXCLUDE_TOP]
        for n in names:
            rel = os.path.relpath(os.path.join(base, n), ROOT).replace("\\", "/")
            files.append(rel)
    return files


def iter_dist_files():
    d = os.path.join(ROOT, "dist")
    if not os.path.isdir(d):
        sys.exit("dist 不存在，请先 npm run build（或去掉 --no-build）")
    files = []
    for base, dirs, names in os.walk(d):
        for n in names:
            files.append(os.path.relpath(os.path.join(base, n), d).replace("\\", "/"))
    return files, d


def build_tree(root, files):
    entries = []
    for i, rel in enumerate(files, 1):
        p = os.path.join(root, rel.replace("/", os.sep))
        with open(p, "rb") as f:
            raw = f.read()
        _, blob = call("POST", "/repos/%s/%s/git/blobs" % (OWNER, REPO),
                       {"content": base64.b64encode(raw).decode("ascii"),
                        "encoding": "base64"})
        entries.append({"path": rel, "mode": "100644", "type": "blob", "sha": blob["sha"]})
        print("  [%d/%d] %s (%.0f KB)" % (i, len(files), rel, len(raw) / 1024))
    return put_tree(entries)


def put_tree(entries):
    """建 tree。若 token 没有 workflow 权限，GitHub 对含 .github/workflows/ 的
    请求返回 404（而不是 403），此时自动剔除这些文件重试。"""
    try:
        _, tree = call("POST", "/repos/%s/%s/git/trees" % (OWNER, REPO),
                       {"tree": entries}, ok=(201,))
        return tree["sha"]
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        keep = [x for x in entries if not x["path"].startswith(".github/workflows/")]
        if len(keep) == len(entries):
            raise
        print("  提示：token 缺少 workflow 权限，本次跳过 %d 个工作流文件"
              "（可稍后在 GitHub 网页端添加，或换带 workflow 权限的 token 重发）"
              % (len(entries) - len(keep)))
        _, tree = call("POST", "/repos/%s/%s/git/trees" % (OWNER, REPO),
                       {"tree": keep}, ok=(201,))
        return tree["sha"]


def head_sha(branch):
    try:
        _, ref = call("GET", "/repos/%s/%s/git/ref/heads/%s" % (OWNER, REPO, branch))
        return ref["object"]["sha"]
    except Exception:
        return None


def bootstrap():
    """空仓库不能直接建 blob（409 Git Repository is empty），先用 Contents API
    造出第一个提交，之后才能用 Git Data API 批量写入。"""
    if head_sha("main"):
        return
    print("== 空仓库，创建初始提交 ==")
    content = base64.b64encode(b"# face-paint-coloring\n").decode("ascii")
    call("PUT", "/repos/%s/%s/contents/README.md" % (OWNER, REPO),
         {"message": "chore: 初始化仓库", "content": content, "branch": "main"},
         ok=(201, 200, 422))


def publish(branch, root, files, message):
    print("\n== 发布 %s（%d 个文件）==" % (branch, len(files)))
    tree = build_tree(root, files)
    parent = head_sha(branch)
    payload = {"message": message, "tree": tree}
    parents = [parent] if parent else []
    payload["parents"] = parents
    _, commit = call("POST", "/repos/%s/%s/git/commits" % (OWNER, REPO), payload)
    if parent:
        call("PATCH", "/repos/%s/%s/git/refs/heads/%s" % (OWNER, REPO, branch),
             {"sha": commit["sha"], "force": True})
    else:
        call("POST", "/repos/%s/%s/git/refs" % (OWNER, REPO),
             {"ref": "refs/heads/" + branch, "sha": commit["sha"]})
    print("  已提交 %s -> %s" % (branch, commit["sha"][:8]))
    return commit["sha"]


def enable_pages():
    print("\n== 开启 GitHub Pages（来源 gh-pages 分支）==")
    src = {"source": {"branch": "gh-pages", "path": "/"}}
    status, body = call("POST", "/repos/%s/%s/pages" % (OWNER, REPO), src,
                        ok=(201, 409, 422))
    if status in (409, 422):
        call("PUT", "/repos/%s/%s/pages" % (OWNER, REPO), src)
        print("  Pages 已存在，已更新为 gh-pages 分支")
    else:
        print("  Pages 已创建")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-build", action="store_true", help="跳过 npm run build")
    ap.add_argument("--pages", action="store_true", help="顺带开启/更新 Pages")
    ap.add_argument("-m", "--message", default="chore: 更新")
    a = ap.parse_args()

    if not a.no_build:
        print("== 构建 ==")
        subprocess.run("npm run build", cwd=ROOT, shell=True, check=True)

    bootstrap()
    files = iter_source_files()
    publish("main", ROOT, files, a.message)

    dist_files, dist_root = iter_dist_files()
    publish("gh-pages", dist_root, dist_files, a.message)

    if a.pages:
        enable_pages()

    print("\n完成。线上地址：https://%s.github.io/%s/" % (OWNER.lower(), REPO))


if __name__ == "__main__":
    main()
