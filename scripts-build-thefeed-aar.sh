#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
WORK="$RUNNER_TEMP/thefeed-src"
PIN="f08e2fd4d292826270d32622bb7ea8575e54a838"
git clone https://github.com/sartoopjj/thefeed.git "$WORK"
git -C "$WORK" checkout --detach "$PIN"
cd "$WORK"
go mod download
go install golang.org/x/mobile/cmd/gomobile@latest
gomobile init
export ANDROID_NDK_HOME="${ANDROID_HOME}/ndk/27.2.12479018"
export ANDROID_NDK_ROOT="$ANDROID_NDK_HOME"
test -d "$ANDROID_NDK_HOME" || { echo "Android NDK not found: $ANDROID_NDK_HOME"; exit 1; }
./scripts/gomobile-android-aar.sh "$ROOT/android/app/libs/thefeed-mobile.aar" "-s -w"
