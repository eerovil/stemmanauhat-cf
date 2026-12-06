#!/usr/bin/env bash
# Publish one song's cut of a concert recording (eerovil/eeron-omat-taskit#344) to the live site
# (or the local one with --local). <dir> is what align.py wrote. See README.md here.
#
#   ./scripts/recordings/publish-recording.sh [--local] <choir> <slug> <id> "<name>" <YYYY-MM-DD|-> <dir> [--prune]
#
# The container sees only this checkout, so the two files are copied under .wrangler/ (git-ignored) first.
set -euo pipefail
here=$PWD
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
where=--remote
[ "${1:-}" = "--local" ] && { where=--local; shift; }
[ "$#" -ge 6 ] || { sed -n 5p "$0" >&2; exit 2; }
choir=$1 slug=$2 id=$3 name=$4 day=$5 src=$6; shift 6
case $src in /*) ;; *) src=$here/$src ;; esac  # a relative folder is the caller's, not this checkout's
dest=.wrangler/publish-recording
rm -rf "$dest"; mkdir -p "$dest"
for f in audio.mp3 timing.json; do
  [ -f "$src/$f" ] || { echo "missing $src/$f" >&2; exit 2; }
  cp "$src/$f" "$dest/"
done
run=(./scripts/run.sh)
[ "$where" = "--remote" ] && run+=(--cloudflare)
status=0
"${run[@]}" node scripts/recordings/publish-recording.mjs "$where" "$choir" "$slug" "$id" "$name" "$day" "$dest" "$@" || status=$?
rm -rf "$dest"
exit "$status"
