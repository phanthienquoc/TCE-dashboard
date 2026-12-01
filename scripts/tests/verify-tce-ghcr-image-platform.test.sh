#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
helper="$repo_root/scripts/verify-tce-ghcr-image-platform.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

cat > "$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${MOCK_DOCKER_LOG:?}"
mode="${MOCK_MODE:-valid}"
case "$1 $2 $3" in
  "buildx imagetools inspect")
    image="$4"
    echo "Name: $image"
    echo "MediaType: application/vnd.docker.distribution.manifest.v2+json"
    echo "Digest: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    ;;
  "pull --platform linux/arm64")
    [[ "$mode" != "pull-fails" ]] || { echo "no matching manifest" >&2; exit 1; }
    ;;
  "image inspect --format")
    format="$4"
    image="$5"
    image_repository="${image%:*}"
    if [[ "$format" == "{{.Os}}/{{.Architecture}}" ]]; then
      if [[ "$mode" == "wrong-platform" ]]; then
        echo "linux/amd64"
      else
        echo "linux/arm64"
      fi
    elif [[ "$format" == "{{range .RepoDigests}}{{println .}}{{end}}" ]]; then
      if [[ "$mode" == "wrong-digest" ]]; then
        echo "$image_repository@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
      else
        echo "$image_repository@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      fi
    else
      echo "unexpected inspect format: $format" >&2
      exit 90
    fi
    ;;
  *)
    echo "unexpected docker invocation: $*" >&2
    exit 91
    ;;
esac
MOCK
chmod +x "$tmp/docker"

export PATH="$tmp:$PATH"
export MOCK_DOCKER_LOG="$tmp/docker.log"
repo="phanthienquoc/tce-dashboard"
tag="prod-v1.2.3-0123456789abcdef0123456789abcdef01234567"

run_valid() {
  : > "$MOCK_DOCKER_LOG"
  : > "$tmp/github-output"
  GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE=valid bash "$helper" "$repo" "$tag" > "$tmp/valid.log"
  grep -Fq "Verified TCE web: sha256:aaaaaaaa" "$tmp/valid.log"
  grep -Fq "Verified TCE service: sha256:aaaaaaaa" "$tmp/valid.log"
  [[ "$(grep -c '^web_digest=' "$tmp/github-output")" -eq 1 ]]
  [[ "$(grep -c '^service_digest=' "$tmp/github-output")" -eq 1 ]]
  [[ "$(grep -c -- '--platform linux/arm64' "$MOCK_DOCKER_LOG")" -eq 2 ]]
}

run_valid

for mode in pull-fails wrong-platform wrong-digest; do
  : > "$MOCK_DOCKER_LOG"
  : > "$tmp/github-output"
  if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE="$mode" bash "$helper" "$repo" "$tag" > "$tmp/$mode.log" 2>&1; then
    echo "$mode was incorrectly accepted." >&2
    exit 1
  fi
done

: > "$MOCK_DOCKER_LOG"
: > "$tmp/github-output"
if GITHUB_OUTPUT="$tmp/github-output" MOCK_MODE=valid bash "$helper" "$repo" "prod-v1.2.3-short" > "$tmp/invalid-tag.log" 2>&1; then
  echo "Invalid immutable release tag was incorrectly accepted." >&2
  exit 1
fi
[[ ! -s "$MOCK_DOCKER_LOG" ]]

echo "TCE GHCR ARM64 registry verification tests passed."
