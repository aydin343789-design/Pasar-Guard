#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/android/app"
PKG="$APP/src/main/java/ir/pasargad/messenger"
mkdir -p "$PKG" "$APP/libs"
cp "$ROOT/android-native/TheFeedNativePlugin.java" "$PKG/TheFeedNativePlugin.java"
python - "$PKG/MainActivity.java" "$APP/build.gradle" <<'PY'
from pathlib import Path
import sys
activity=Path(sys.argv[1])
if not activity.exists():
    raise SystemExit(f'MainActivity not found: {activity}')
s=activity.read_text()
if 'registerPlugin(TheFeedNativePlugin.class)' not in s:
    marker='public class MainActivity extends BridgeActivity {'
    if marker not in s:
        raise SystemExit('Unexpected Capacitor MainActivity template')
    s=s.replace(marker, marker+'''
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(TheFeedNativePlugin.class);
        super.onCreate(savedInstanceState);
    }''',1)
activity.write_text(s)
gradle=Path(sys.argv[2])
g=gradle.read_text()
dep="implementation files('libs/thefeed-mobile.aar')"
if dep not in g:
    marker='dependencies {'
    if marker not in g:
        raise SystemExit('Gradle dependencies block not found')
    g=g.replace(marker, marker+'\\n    '+dep,1)
gradle.write_text(g)
PY
test -s "$APP/libs/thefeed-mobile.aar"
echo "TheFeed Java Capacitor plugin and pinned AAR are wired."
