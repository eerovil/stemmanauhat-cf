#!/usr/bin/env bash
# Publish one song's cut of a concert recording (eerovil/eeron-omat-taskit#344) to the live site
# (or the local one with --local). <dir> is what song-app's align.py wrote. See README.md here.
#
#   ./scripts/recordings/publish-recording.sh [--local] <choir> <slug> <id> "<name>" <YYYY-MM-DD|-> <dir> [--asked] [--open-list]
#
# The container sees only this checkout, so the two files are copied under .wrangler/ (git-ignored) first,
# into a folder of this run's own: two runs at once never read each other's files (review of #164).
# PUBLISH_RECORDING_RUN (one program) replaces ./scripts/run.sh in the tests.
set -euo pipefail
here=$PWD
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
where=--remote
[ "${1:-}" = "--local" ] && { where=--local; shift; }
[ "$#" -ge 6 ] || { sed -n 5p "$0" >&2; exit 2; }
choir=$1 slug=$2 id=$3 name=$4 day=$5 src=$6; shift 6
case $src in /*) ;; *) src=$here/$src ;; esac  # a relative folder is the caller's, not this checkout's
mkdir -p .wrangler
dest=$(mktemp -d .wrangler/publish-recording.XXXXXX)
trap 'rm -rf "$dest"' EXIT
for f in audio.mp3 timing.json; do
  [ -f "$src/$f" ] || { echo "missing $src/$f" >&2; exit 2; }
  cp "$src/$f" "$dest/"
done
run=("${PUBLISH_RECORDING_RUN:-./scripts/run.sh}")
[ "$where" = "--remote" ] && run+=(--cloudflare)
"${run[@]}" node scripts/recordings/publish-recording.mjs "$where" "$choir" "$slug" "$id" "$name" "$day" "$dest" "$@"
