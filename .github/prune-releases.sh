#!/bin/sh
# prune-releases.sh <prefix>: keeps the 5 newest releases whose tag is
# <prefix>X.Y.Z (v or shell-v) and deletes the older ones; their git tags
# stay. As tools/prune-releases.ps1, for .github/workflows/release.yml.
set -eu
prefix="$1"
keep="${KEEP:-5}"
repo="${GITHUB_REPOSITORY:-maattisc/maos}"
page=1
: > /tmp/maos-tags
while :; do
  got="$(gh api "repos/$repo/releases?per_page=100&page=$page" --jq '.[].tag_name')"
  [ -n "$got" ] || break
  printf '%s\n' "$got" >> /tmp/maos-tags
  page=$((page + 1))
done
grep -E "^${prefix}[0-9]+\.[0-9]+\.[0-9]+$" /tmp/maos-tags | sed "s/^${prefix}//" | sort -V -r |
  tail -n +"$((keep + 1))" | while read -r v; do
    gh release delete "${prefix}${v}" --repo "$repo" --yes && echo "deleted release ${prefix}${v}"
  done
