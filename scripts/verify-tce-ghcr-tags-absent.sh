#!/usr/bin/env bash
set -euo pipefail

repository="${1:-}"
release_tag="${2:-}"
source_sha="${3:-}"

[[ "$repository" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || {
  echo "Usage: $0 owner/repository <prod-vX.Y.Z-full-source-sha> <full-source-sha>" >&2
  exit 2
}
[[ "$source_sha" =~ ^[0-9a-f]{40}$ ]] || {
  echo "Expected a full 40-character lowercase source SHA; refusing publication." >&2
  exit 2
}
[[ "$release_tag" =~ ^prod-v[0-9]+\\.[0-9]+\\.[0-9]+-[0-9a-f]{40}$ ]] || {
  echo "Expected a stable semver release tag containing a full source SHA; refusing publication." >&2
  exit 2
}
[[ "$release_tag" == *-"$source_sha" ]] || {
  echo "Release tag is not bound to the expected source SHA; refusing publication." >&2
  exit 2
}
command -v docker >/dev/null 2>&1 || {
  echo "Docker is required to inspect GHCR tags before publication." >&2
  exit 2
}
[[ -n "${GITHUB_OUTPUT:-}" && -f "$GITHUB_OUTPUT" && -w "$GITHUB_OUTPUT" ]] || {
  echo "GITHUB_OUTPUT must reference a writable file for release-state output." >&2
  exit 2
}

existing=0
absent=0

# Accept only a complete pair: both absent for a fresh publish, or both
# present for a retry that will verify and reuse the immutable registry images.
# A partial pair or an inspection/auth/network error remains fail-closed.
for component in web service; do
  image="ghcr.io/${repository}/${component}:${release_tag}"
  if inspect_output="$(docker buildx imagetools inspect "$image" 2>&1)"; then
    echo "Found immutable release tag; it will only be reused after digest and ARM64 verification: $image"
    existing=$((existing + 1))
  else
    inspect_status=$?
    # Buildx reports a GHCR 404 as the exact 'ERROR: <image>: not found' line.
    # Match known missing-manifest responses; auth, network and other failures
    # must never be interpreted as permission to publish.
    if grep -Fqx "ERROR: $image: not found" <<< "$inspect_output" || \
      grep -Eiq '(^|[^0-9])404([^0-9]|$)|manifest unknown|name_unknown|no such manifest|manifest not found' <<< "$inspect_output"; then
      echo "Verified immutable tag is absent: $image"
      absent=$((absent + 1))
    else
      echo "::error::Unable to verify immutable tag state (docker exit $inspect_status); refusing publication: $image" >&2
      printf '%s\\n' "$inspect_output" >&2
      exit 1
    fi
  fi
done

if [[ "$existing" -eq 0 && "$absent" -eq 2 ]]; then
  publish_images=true
  echo "Both immutable TCE GHCR release tags are absent; publication may proceed."
elif [[ "$existing" -eq 2 && "$absent" -eq 0 ]]; then
  publish_images=false
  echo "Both immutable TCE GHCR release tags already exist; publication will be skipped and both images verified before promotion."
else
  echo "::error::Partial immutable release tag pair ($existing existing, $absent absent); refusing publication and GitOps promotion." >&2
  exit 1
fi

printf 'publish_images=%s\\n' "$publish_images" >> "$GITHUB_OUTPUT"
