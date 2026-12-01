#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
helper="$repo_root/scripts/verify-tce-ghcr-tags-absent.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

cat > "$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "$#" -eq 4 && "$1" == "buildx" && "$2" == "imagetools" && "$3" == "inspect" ]] || {
  echo "unexpected docker invocation: $*" >&2
  exit 90
}
image="$4"
component="${image##*/}"
component="${component%%:*}"
printf '%s\\n' "$component" >> "${MOCK_DOCKER_LOG:?}"
mode="${MOCK_MODE:-absent}"

case "$mode:$component" in
  absent:*|missing_manifest:*)
    if [[ "$mode" == "missing_manifest" ]]; then
      echo "ERROR: no such manifest: $image" >&2
    else
      echo "ERROR: unexpected status from HEAD request: 404 Not Found" >&2
    fi
    exit 1
    ;;
  existing:* )
    echo "Name: $image"
    exit 0
    ;;
  partial_web:web|partial_service:service)
    echo "Name: $image"
    exit 0
    ;;
  partial_web:service|partial_service:web)
    echo "ERROR: unexpected status from HEAD request: 404 Not Found" >&2
    exit 1
    ;;
  forbidden:*)
    echo "ERROR: unexpected status from HEAD request: 403 Forbidden" >&2
    exit 1
    ;;
  unauthorized:*)
    echo "ERROR: unexpected status from HEAD request: 401 Unauthorized" >&2
    exit 1
    ;;
  repository_not_found:*)
    echo "ERROR: repository not found" >&2
    exit 1
    ;;
  *)
    echo "unknown mock mode" >&2
    exit 91
    ;;
esac
MOCK
chmod +x "$tmp/docker"

export PATH="$tmp:$PATH"
export MOCK_DOCKER_LOG="$tmp/docker.log"
repo="phanthienquoc/tce-dashboard"
sha="0123456789abcdef0123456789abcdef01234567"
tag="prod-v1.2.3-$sha"

run_success() {
  local mode="$1"
  local expected="$2"
  : > "$MOCK_DOCKER_LOG"
  : > "$tmp/github-output"
  GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE="$mode" bash "$helper" "$repo" "$tag" "$sha" > "$tmp/$mode.log"
  [[ "$(wc -l < "$MOCK_DOCKER_LOG")" -eq 2 ]]
  grep -Fxq "publish_images=$expected" "$tmp/github-output"
}

run_success absent true
grep -Fq "Both immutable TCE GHCR release tags are absent" "$tmp/absent.log"

run_success missing_manifest true
grep -Fq "Both immutable TCE GHCR release tags are absent" "$tmp/missing_manifest.log"

run_success existing false
grep -Fq "Both immutable TCE GHCR release tags already exist" "$tmp/existing.log"

for mode in partial_web partial_service; do
  : > "$MOCK_DOCKER_LOG"
  : > "$tmp/github-output"
  if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE="$mode" bash "$helper" "$repo" "$tag" "$sha" > "$tmp/$mode.log" 2>&1; then
    echo "$mode was incorrectly accepted." >&2
    exit 1
  fi
  grep -Fq "Partial immutable release tag pair" "$tmp/$mode.log"
  [[ "$(wc -l < "$MOCK_DOCKER_LOG")" -eq 2 ]]
  [[ ! -s "$tmp/github-output" ]]
done

for mode in forbidden unauthorized repository_not_found; do
  : > "$MOCK_DOCKER_LOG"
  : > "$tmp/github-output"
  if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE="$mode" bash "$helper" "$repo" "$tag" "$sha" > "$tmp/$mode.log" 2>&1; then
    echo "$mode was incorrectly treated as an absent immutable tag." >&2
    exit 1
  fi
  grep -Fq "Unable to verify immutable tag state" "$tmp/$mode.log"
  [[ "$(wc -l < "$MOCK_DOCKER_LOG")" -eq 1 ]]
  [[ ! -s "$tmp/github-output" ]]
done

: > "$MOCK_DOCKER_LOG"
: > "$tmp/github-output"
if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE=absent bash "$helper" "$repo" "prod-v1.2.3-shortsha" "$sha" > "$tmp/invalid-tag.log" 2>&1; then
  echo "Release tag without a full source SHA was incorrectly accepted." >&2
  exit 1
fi
[[ ! -s "$MOCK_DOCKER_LOG" ]]
[[ ! -s "$tmp/github-output" ]]

: > "$MOCK_DOCKER_LOG"
if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE=absent bash "$helper" "$repo" "$tag" "short-sha" > "$tmp/invalid-sha.log" 2>&1; then
  echo "Short source SHA was incorrectly accepted." >&2
  exit 1
fi
[[ ! -s "$MOCK_DOCKER_LOG" ]]

if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE=absent bash "$helper" "$repo" "prod-v1.2.3-ffffffffffffffffffffffffffffffffffffffff" "$sha" > "$tmp/mismatched-sha.log" 2>&1; then
  echo "Release tag bound to another source SHA was incorrectly accepted." >&2
  exit 1
fi
[[ ! -s "$MOCK_DOCKER_LOG" ]]

echo "TCE immutable GHCR tag-state tests passed."
