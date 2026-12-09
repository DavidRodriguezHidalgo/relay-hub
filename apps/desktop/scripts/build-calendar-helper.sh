#!/usr/bin/env bash
# Builds native/build/RelayCalendar.app from native/calendar-helper and signs it ad hoc.
# Skips the build when the inputs are unchanged: a new ad hoc signature resets the app's calendar permission.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/native/calendar-helper"
build="$root/native/build"
app="$build/RelayCalendar.app"
stamp="$build/.inputs-sha256"

hash="$(cat "$src/main.swift" "$src/Info.plist" "$0" | shasum -a 256 | cut -d' ' -f1)"
if [ -x "$app/Contents/MacOS/RelayCalendar" ] && [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$hash" ]; then
  echo "RelayCalendar is up to date"
  exit 0
fi

rm -rf "$app" "$stamp"
mkdir -p "$app/Contents/MacOS"
swiftc -O -framework EventKit "$src/main.swift" -o "$app/Contents/MacOS/RelayCalendar"
cp "$src/Info.plist" "$app/Contents/Info.plist"
codesign --force -s - "$app"
echo "$hash" > "$stamp"
