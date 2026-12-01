#!/usr/bin/env bash
set -euo pipefail

repository="${1:-}"
release_tag="${2:-}"

[[ "$repository" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || {
  echo "Usage: $0 owner/repository <prod-vX.Y.Z-full-source-sha>" >&2
  exit 2
}
[[ "$release_tag" =~ ^prod-v[0-9]+\\.[0-9]+\\.[0-9]+-[0-9a-f]{40}$ ]] || {
  echo "Expected an immutable release tag containing a full source SHA; refusing registry verification." >&2
  exit 2
}
command -v docker >/dev/null 2>&1 || {
  echo "Docker is required to verify published GHCR images." >&2
  exit 2
}
[[ -n "${GITHUB_OUTPUT:-}" && -f "$GITHUB_OUTPUT" && -w "$GITHUB_OUTPUT" ]] || {
  echo "GITHUB_OUTPUT must reference a writable file for immutable image digests." >&2
  exit 2
}

for component in web service; do
  image="ghcr.io/$repository/$component:$release_tag"
  image_repository="ghcr.io/$repository/$component"

  if ! inspect_output="$(docker buildx imagetools inspect "$image" 2>&1)"; then
    echo "::error::Unable to inspect published GHCR image: $image" >&2
    printf '%s\\n' "$inspect_output" >&2
    exit 1
  fi

  digest="$(awk '$1 == "Digest:" {print $2; exit}' <<< "$inspect_output")"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || {
    echo "::error::Unable to resolve immutable registry digest for $image." >&2
    printf '%s\\n' "$inspect_output" >&2
    exit 1
  }

  # imagetools inspect omits Platform for a single-image manifest. Pulling
  # the exact registry tag and inspecting its config verifies the real OS/arch
  # for both single manifests and multi-platform indexes.
  if ! pull_output="$(docker pull --platform linux/arm64 "$image" 2>&1)"; then
    echo "::error::Unable to pull $image for linux/arm64." >&2
    printf '%s\\n' "$pull_output" >&2
    exit 1
  fi

  platform="$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")"
  [[ "$platform" == "linux/arm64" ]] || {
    echo "::error::Published TCE image $image has platform $platform; expected linux/arm64." >&2
    exit 1
  }

  repo_digests="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image")"
  if ! grep -Fqx "$image_repository@$digest" <<< "$repo_digests"; then
    echo "::error::Pulled image digest does not match the immutable registry digest for $image." >&2
    printf '%s\\n' "$repo_digests" >&2
    exit 1
  fi

  echo "${component}_digest=$digest" >> "$GITHUB_OUTPUT"
  echo "Verified TCE $component: $digest ($platform)"
done

grep -Eq '^web_digest=sha256:[0-9a-f]{64}$' "$GITHUB_OUTPUT"
grep -Eq '^service_digest=sha256:[0-9a-f]{64}$' "$GITHUB_OUTPUT"
