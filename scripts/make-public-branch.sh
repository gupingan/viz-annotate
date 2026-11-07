#!/usr/bin/env bash
# 从当前分支切一条**干净的公开分支**，用来推 GitHub。
#
# 本地主线上什么都在（AOCI 靠这些文件做治理），公开分支上不带它们，
# 连本脚本自己也不带 —— 它的清单里写着 AOCI 资产的名字。
# 分支名取 main：.changeset/config.json 的 baseBranch 与四个 workflow 都指着它。
# 用法：  bash scripts/make-public-branch.sh [分支名]   # 默认 main
set -euo pipefail

BRANCH="${1:-main}"
STRIP=(.aoci aoci.txt aoci.meta.txt aoci.code.txt AGENTS.md .mcp.json scripts)

git checkout -B "$BRANCH"
git rm -r --cached -q --ignore-unmatch -- "${STRIP[@]}"
# 追加前先查，重复运行不会把同一段写进 .gitignore 两遍
if ! grep -qF '.aoci/' .gitignore; then
  printf '\n# 公开分支不带 AOCI 资产与本脚本\n.aoci/\naoci.txt\naoci.meta.txt\naoci.code.txt\nAGENTS.md\n.mcp.json\nscripts/\n' >> .gitignore
  git add .gitignore
fi
git commit -q -m "chore: 公开分支剔除 AOCI 资产"

echo "已就绪。推 GitHub 用：  git push -u origin $BRANCH"
echo "回到本地主线用：      git checkout master"
