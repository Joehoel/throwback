#!/usr/bin/env bash
# The owner confirms the exact main revision. A tag can be lightweight or annotated.
set -euo pipefail
tag=${1:?version tag required}
revision=${2:?confirmed commit required}
if [[ ! $tag =~ ^v(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)$ ]]; then
    echo "Expected vMAJOR.MINOR.PATCH with minor and patch below 100" >&2
    exit 1
fi
code=$((BASH_REMATCH[1] * 10000 + BASH_REMATCH[2] * 100 + BASH_REMATCH[3]))
[[ $code -gt 0 && $code -le 2100000000 ]] || exit 1
[[ $revision =~ ^[0-9a-f]{40}$ ]]
[[ $(git rev-parse --verify HEAD) == "$revision" ]]
[[ $(git rev-parse --verify refs/remotes/origin/main) == "$revision" ]]
[[ $(git rev-parse --verify "refs/tags/$tag^{commit}") == "$revision" ]]
git rev-parse --verify "refs/tags/$tag"
