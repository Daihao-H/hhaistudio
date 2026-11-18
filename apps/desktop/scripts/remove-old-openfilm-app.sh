#!/bin/sh
# HHAIStudio on macOS: the old upstream OpenFilm app must not stay next to ours.
#
# The upstream's macOS app has its own bundle id (dev.openfilm.desktop), so it cannot be updated in place: installing
# HHAIStudio leaves the old OpenFilm.app where it is. The two apps then both want a Studio (the upstream's port 4747,
# ours 4748) and each keep their own data folder (~/.openfilm, ~/.hhai-studio), which reads as "the projects are gone".
#
# This script takes the old app out of the way:
#   · it looks for an app whose bundle id is the upstream's (dev.openfilm.*) in /Applications, /Applications/Utilities
#     and ~/Applications (and in any folder given with --from=);
#   · it moves that app to the Trash -- recoverable, never rm -rf;
#   · it never touches the person's data: ~/.openfilm, ~/Library/Application Support/OpenFilm and the old project
#     library stay exactly as they are (the migration tool imports them: tools\migrate);
#   · it never touches HHAIStudio itself (dev.hhai.studio), nor any other app.
#
# It is meant to run from the app at its first start on macOS (scripts\macos-legacy-cleanup.md says where), and it can
# be run by hand from a terminal:
#
#   sh remove-old-openfilm-app.sh --dry-run      # what would be moved to the Trash
#   sh remove-old-openfilm-app.sh                # move it to the Trash
#
# Exit codes: 0 = nothing to do, or the old app is in the Trash; 1 = something went wrong.

set -u

UPSTREAM_ID_PREFIX='dev.openfilm.'
OUR_ID_PREFIX='dev.hhai.'
DRY_RUN=0
QUIET=0
ONLY=0
FOLDER_LIST=''
FOUND=0
MOVED=0

say() { [ "$QUIET" -eq 1 ] || printf '%s\n' "$*"; }
die() { printf 'remove-old-openfilm-app: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage: remove-old-openfilm-app.sh [options]

  --dry-run          say what would be moved to the Trash, change nothing
  --quiet            say nothing (only the exit code)
  --from=<folder>    a folder to look in (may be given more than once)
  --only             look only in the folders given with --from=, not in the usual places
  --help             this text

Exit codes: 0 = nothing to do, or the old app is in the Trash; 1 = something went wrong.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --quiet) QUIET=1 ;;
    --only) ONLY=1 ;;
    --from=*)
      value=${1#--from=}
      [ -n "$value" ] || die "--from= needs a folder"
      FOLDER_LIST=$(printf '%s\n%s' "$FOLDER_LIST" "$value" | sed '/^$/d')
      ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
  shift
done

# The bundle id of an app: what it really is, not what its name says.
bundle_id() {
  info="$1/Contents/Info.plist"
  [ -f "$info" ] || return 1
  if [ -x /usr/libexec/PlistBuddy ]; then
    value=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$info" 2>/dev/null)
    if [ -n "$value" ]; then printf '%s\n' "$value"; return 0; fi
  fi
  if command -v defaults >/dev/null 2>&1; then
    value=$(defaults read "$info" CFBundleIdentifier 2>/dev/null)
    if [ -n "$value" ]; then printf '%s\n' "$value"; return 0; fi
  fi
  value=$(tr '\n' ' ' < "$info" | sed -n 's/.*<key>CFBundleIdentifier<\/key>[[:space:]]*<string>\([^<]*\)<\/string>.*/\1/p')
  [ -n "$value" ] || return 1
  printf '%s\n' "$value"
}

# Into the Trash, where the person can put it back. Never a deletion.
trash_move() {
  target="$1"
  trash="$HOME/.Trash"
  [ -d "$trash" ] || mkdir -p "$trash" 2>/dev/null || return 1
  name=$(basename "$target")
  dest="$trash/$name"
  counter=1
  while [ -e "$dest" ]; do
    dest="$trash/$name $counter"
    counter=$((counter + 1))
  done
  mv "$target" "$dest" 2>/dev/null || return 1
  printf '%s\n' "$dest"
}

# The folders to look in.
FOLDERS="$FOLDER_LIST"
if [ "$ONLY" -eq 0 ]; then
  FOLDERS=$(printf '%s\n%s\n%s\n%s' "$FOLDER_LIST" '/Applications' '/Applications/Utilities' "$HOME/Applications" | sed '/^$/d')
fi

OLD_IFS=$IFS
IFS='
'
# shellcheck disable=SC2086
set -- $FOLDERS
IFS=$OLD_IFS

for folder in "$@"; do
  [ -d "$folder" ] || continue
  for app in "$folder"/*.app; do
    [ -d "$app" ] || continue
    id=$(bundle_id "$app") || continue
    case "$id" in
      "$OUR_ID_PREFIX"*) continue ;;                    # ours: never touch it
      "$UPSTREAM_ID_PREFIX"*) ;;                        # the upstream's: this one
      *) continue ;;                                    # somebody else's app
    esac
    FOUND=$((FOUND + 1))
    if [ "$DRY_RUN" -eq 1 ]; then
      say "would move to the Trash: $app (bundle id $id)"
      continue
    fi
    if command -v pgrep >/dev/null 2>&1 && pgrep -x "$(basename "$app" .app)" >/dev/null 2>&1; then
      say "the old app is still running: quit it (it keeps its unsaved work), then start HHAIStudio again"
    fi
    dest=$(trash_move "$app") || {
      say "could not move $app to the Trash (it may need an administrator's rights: move it to the Trash by hand)"
      continue
    }
    MOVED=$((MOVED + 1))
    say "moved to the Trash: $app -> $dest (the person's data was left alone: ~/.openfilm is still there)"
  done
done

if [ "$FOUND" -eq 0 ]; then
  say "no old OpenFilm app is installed: nothing to do"
fi
if [ "$DRY_RUN" -eq 1 ] && [ "$FOUND" -gt 0 ]; then
  say "that was a try: nothing was moved"
fi
exit 0
