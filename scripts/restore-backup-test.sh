#!/usr/bin/env bash
# Monthly restore test: clone the latest kyle-beck site bundle into a temp
# directory, build it, and run the HTML placeholder check.
# Does not deploy, publish, or push. Does not print secrets.
set -euo pipefail

BUNDLES_DIR="${BUNDLES_DIR:-/workspace/site-backups/bundles}"
EXPECT_Z3_SHA="${EXPECT_Z3_SHA:-11c107cd77dd5b7f6c79bfaa7c9f9824ebd4b8450f5e316c64b32180139fcd4b}"
KEEP="${KEEP:-0}"

if [[ ! -d "$BUNDLES_DIR" ]]; then
  echo "Bundles directory is missing: $BUNDLES_DIR" >&2
  exit 1
fi

# Prefer the dated filename, not mtime, so a copied older file cannot win.
latest_bundle="$(
  find "$BUNDLES_DIR" -maxdepth 1 -type f -name 'kyle-beck-*.bundle' \
    | sed 's/.*kyle-beck-//' | sed 's/\.bundle$//' \
    | sort \
    | tail -n 1 \
    | awk -v dir="$BUNDLES_DIR" '{print dir "/kyle-beck-" $0 ".bundle"}'
)"

if [[ -z "${latest_bundle}" || ! -f "$latest_bundle" ]]; then
  echo "No kyle-beck-*.bundle files in $BUNDLES_DIR" >&2
  exit 1
fi

meta="${latest_bundle%.bundle}.meta.json"
echo "Using bundle: $latest_bundle"

# A bundle is a complete git repo on its own. Do not run `git bundle verify`
# against an empty temp directory; that check needs a related checkout and
# is what made an earlier monthly run report a good bundle as broken.
tmpdir="$(mktemp -d /tmp/kyle-beck-restore-XXXXXX)"
cleanup() {
  if [[ "$KEEP" != "1" ]]; then
    rm -rf "$tmpdir"
  else
    echo "Kept restore at $tmpdir"
  fi
}
trap cleanup EXIT

restore="$tmpdir/repo"
# Clone is the restore. It works without a pre-existing copy of the repo.
git clone --quiet --branch main "$latest_bundle" "$restore"
head_sha="$(git -C "$restore" rev-parse HEAD)"
echo "Restored main at $head_sha"

if [[ -f "$meta" ]]; then
  meta_sha="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("main_sha") or "")' "$meta")"
  if [[ -n "$meta_sha" && "$meta_sha" != "$head_sha" ]]; then
    echo "Bundle main SHA $head_sha does not match $meta ($meta_sha)" >&2
    exit 1
  fi
  echo "Metadata SHA matches."
fi

z3="$restore/z3-webgpu.html"
if [[ -f "$z3" ]]; then
  z3_sha="$(sha256sum "$z3" | awk '{print $1}')"
  echo "Restored z3-webgpu.html sha256 $z3_sha"
  if [[ -n "$EXPECT_Z3_SHA" && "$z3_sha" != "$EXPECT_Z3_SHA" ]]; then
    echo "z3-webgpu.html hash does not match EXPECT_Z3_SHA" >&2
    exit 1
  fi
else
  echo "Restored tree has no z3-webgpu.html" >&2
  exit 1
fi

cd "$restore"
if [[ ! -f package-lock.json ]]; then
  echo "package-lock.json is missing from the restored tree" >&2
  exit 1
fi
npm ci --silent
npm run build

if [[ -f scripts/check-html.mjs ]]; then
  node scripts/check-html.mjs dist
fi

if [[ ! -f dist/index.html ]]; then
  echo "Build did not write dist/index.html" >&2
  exit 1
fi

echo "Restore test passed for $(basename "$latest_bundle") ($head_sha)."
