#!/usr/bin/env bash
# 从当前分支切一条**不含 AOCI 资产**的公开分支，用来推 GitHub。
#
# master 上什么都在（AOCI 靠这些文件做治理），公开分支上不带它们。
# 用法：  bash scripts/make-public-branch.sh [分支名]   # 默认 public
set -euo pipefail

BRANCH="${1:-public}"
AOCI_PATHS=(.aoci aoci.txt aoci.meta.txt aoci.code.txt AGENTS.md .mcp.json)

git checkout -B "$BRANCH"
git rm -r --cached -q --ignore-unmatch -- "${AOCI_PATHS[@]}"
printf '\n# 公开分支不带 AOCI 资产\n.aoci/\naoci.txt\naoci.meta.txt\naoci.code.txt\nAGENTS.md\n.mcp.json\n' >> .gitignore
git add .gitignore
git commit -q -m "chore: 公开分支剔除 AOCI 资产"

echo "已就绪。推 GitHub 用：  git push -u origin $BRANCH"
echo "回到本地主线用：      git checkout master"
