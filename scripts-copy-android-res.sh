#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
RES="$ROOT/android/app/src/main/res"
mkdir -p "$RES"
cp -R "$ROOT/android-res/." "$RES/"
