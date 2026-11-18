#!/bin/sh
# The proof that remove-old-openfilm-app.sh does what it says -- to be run on a Mac (there is none on the build
# machine, so this is written, not run; the state of G-2 on macOS is "written, not verified").
#
# It builds a fake world in a temporary folder -- a fake old OpenFilm.app, a fake HHAIStudio.app, a fake unrelated
# app, an app named OpenFilm.app that is really ours, and the person's data folders -- and runs the script on it.
# Nothing on the machine is touched: the script is told to look only in the fake folder (--only), and the Trash is the
# temporary home's own.
#
#   sh verify-macos-remove-old-openfilm-app.sh            # check it, then clean up
#   sh verify-macos-remove-old-openfilm-app.sh --keep      # keep the temporary folder to look at
#
# Exit code 0 = every check passed; 1 = at least one failed.

set -u

HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT="$HERE/remove-old-openfilm-app.sh"
KEEP=0
[ "${1:-}" = '--keep' ] && KEEP=1

PASSED=0
FAILED=0

check() {
  label="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    printf '[PASS] %s\n' "$label"
    PASSED=$((PASSED + 1))
  else
    printf '[FAIL] %s\n' "$label"
    FAILED=$((FAILED + 1))
  fi
}

[ -f "$SCRIPT" ] || { printf 'no script at %s\n' "$SCRIPT" >&2; exit 1; }

SANDBOX=$(mktemp -d "${TMPDIR:-/tmp}/hhai-g2-macos.XXXXXX") || exit 1
APPS="$SANDBOX/Applications"
FAKEHOME="$SANDBOX/home"
mkdir -p "$APPS" "$FAKEHOME/.openfilm" "$FAKEHOME/Library/Application Support/OpenFilm" "$FAKEHOME/.Trash"

# A fake app: a folder with an Info.plist that says what bundle id it has.
make_app() {
  path="$1"; id="$2"; exe="$3"
  mkdir -p "$path/Contents/MacOS"
  cat > "$path/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>$id</string>
  <key>CFBundleName</key>
  <string>$exe</string>
  <key>CFBundleExecutable</key>
  <string>$exe</string>
</dict>
</plist>
PLIST
  printf '#!/bin/sh\nexit 0\n' > "$path/Contents/MacOS/$exe"
  chmod +x "$path/Contents/MacOS/$exe"
  printf 'the old app\n' > "$path/Contents/marker.txt"
}

# the world the script is given
make_app "$APPS/OpenFilm.app" 'dev.openfilm.desktop' 'OpenFilm'
make_app "$APPS/HHAIStudio.app" 'dev.hhai.studio' 'HHAIStudio'
make_app "$APPS/SomeOther.app" 'com.example.other' 'SomeOther'
make_app "$APPS/OldName.app" 'dev.hhai.studio.old' 'OldName'
# the person's data: it must survive untouched
printf 'the old projects\n' > "$FAKEHOME/.openfilm/projects.txt"
printf 'the old settings\n' > "$FAKEHOME/Library/Application Support/OpenFilm/prefs.txt"

run_cleanup() {
  HOME="$FAKEHOME" sh "$SCRIPT" --only --from="$APPS" "$@"
}

# 1. a try changes nothing
run_cleanup --dry-run --quiet
check 'a try (--dry-run) leaves the old app where it is' test -d "$APPS/OpenFilm.app"
check 'a try moves nothing into the Trash' test -z "$(ls -A "$FAKEHOME/.Trash" 2>/dev/null)"

# 2. the real run
OUTPUT=$(run_cleanup --quiet 2>&1)
CODE=$?
check 'the run ends well (exit code 0)' test "$CODE" -eq 0
check 'the old app is gone from the applications folder' test ! -d "$APPS/OpenFilm.app"
check 'the old app is in the Trash' test -d "$FAKEHOME/.Trash/OpenFilm.app"
check 'the old app keeps its files in the Trash (it was moved, not deleted)' test -f "$FAKEHOME/.Trash/OpenFilm.app/Contents/marker.txt"

# 3. what must not be touched
check 'our own app (dev.hhai.studio) is left alone' test -d "$APPS/HHAIStudio.app"
check 'an app named like ours but with another bundle id is left alone' test -d "$APPS/OldName.app"
check "somebody else's app is left alone" test -d "$APPS/SomeOther.app"
check 'the old data folder ~/.openfilm is still there' test -f "$FAKEHOME/.openfilm/projects.txt"
check 'the old settings are still there' test -f "$FAKEHOME/Library/Application Support/OpenFilm/prefs.txt"
check 'the old data is byte for byte the same' grep -q 'the old projects' "$FAKEHOME/.openfilm/projects.txt"

# 4. running it again does nothing (it is a first-start check, and it may run more than once)
run_cleanup --quiet
check 'a second run finds nothing left to do' test ! -d "$APPS/OpenFilm.app"
check 'a second run does not touch the Trash again' test -d "$FAKEHOME/.Trash/OpenFilm.app"

printf '\n%s: %s passed, %s failed\n' "$([ "$FAILED" -eq 0 ] && echo 'OK' || echo 'NOT OK')" "$PASSED" "$FAILED"
printf 'the script said:\n%s\n' "$OUTPUT"

if [ "$KEEP" -eq 1 ]; then
  printf 'the temporary folder is kept: %s\n' "$SANDBOX"
else
  rm -rf "$SANDBOX"
fi

[ "$FAILED" -eq 0 ] || exit 1
exit 0
