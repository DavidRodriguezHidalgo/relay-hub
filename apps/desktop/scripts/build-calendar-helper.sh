#!/bin/sh
# Builds native/build/RelayCalendar.app from native/calendar-helper and signs it ad hoc.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/native/calendar-helper"
app="$root/native/build/RelayCalendar.app"

rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
swiftc -O -framework EventKit "$src/main.swift" -o "$app/Contents/MacOS/RelayCalendar"
cp "$src/Info.plist" "$app/Contents/Info.plist"
codesign --force -s - "$app"
