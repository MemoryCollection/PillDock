#!/usr/bin/env bash
# 一键提交并推送 PillDock 到远程仓库，省去分步执行与反复确认。
# 用法：./push.sh ["commit message"]
#   不传 message 时按变更文件自动生成；无变更则直接退出。
set -euo pipefail

cd "$(dirname "$0")"

if [ -z "$(git status --porcelain)" ]; then
  echo "工作区干净，无需推送。"
  exit 0
fi

if [ "$#" -gt 0 ]; then
  MSG="$*"
else
  FILES=$(git status --porcelain | awk '{print $NF}' | paste -sd ', ' -)
  MSG="chore: update ${FILES:-files}"
fi

git add -A
git commit -m "$MSG"

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if git rev-parse --verify --quiet "@{u}" >/dev/null; then
  git push
else
  git push -u origin "$BRANCH"
fi

echo "已推送：$(git rev-parse --short HEAD) -> origin/$BRANCH"
