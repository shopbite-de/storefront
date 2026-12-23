#!/usr/bin/env bash
# Refuses a release before anything is built or published (build.yaml):
#
#   RELEASE_TAG=v3.1.2 scripts/release-guard.sh
#
# - the tag is vMAJOR.MINOR.PATCH, optionally with a -prerelease suffix (semver)
# - the checked-out commit is the tag's commit
# - that commit is on main (an ancestor of origin/main)
#
# A release that passes gets its dist-tag, as step output in Actions: "latest",
# or "next" for a prerelease, which must not move "latest" (npm and Docker).
#
# Needs the full history (actions/checkout with fetch-depth: 0): in a shallow
# clone the ancestor check refuses commits that are on main.
set -euo pipefail
export LC_ALL=C

tag=${RELEASE_TAG:-}

refuse() {
  echo "Release refused: $1" >&2
  exit 1
}

number='(0|[1-9][0-9]*)'
identifier="($number|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
semver="^v$number\.$number\.$number(-$identifier(\.$identifier)*)?$"
# %q: a crafted tag must not write workflow commands into the log
[[ $tag =~ $semver ]] ||
  refuse "tag $(printf %q "$tag") is not vMAJOR.MINOR.PATCH[-prerelease]"

commit=$(git rev-parse --verify --quiet "refs/tags/$tag^{commit}") ||
  refuse "tag $tag does not exist in this clone"

[[ $(git rev-parse HEAD) == "$commit" ]] ||
  refuse "the checked-out commit is not the commit of $tag ($commit)"

git rev-parse --verify --quiet "refs/remotes/origin/main^{commit}" >/dev/null ||
  refuse "origin/main is not in this clone"

git merge-base --is-ancestor "$commit" refs/remotes/origin/main ||
  refuse "commit $commit of $tag is not on main"

dist_tag=latest
[[ $tag != *-* ]] || dist_tag=next
echo "dist-tag=$dist_tag" >>"${GITHUB_OUTPUT:-/dev/null}"

echo "Release $tag: commit $commit is on main, published as $dist_tag"
