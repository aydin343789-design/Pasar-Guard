#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/android/app"
JAVA="$APP/src/main/java/ir/pasargad/messenger"
mkdir -p "$JAVA" "$APP/libs"
cp "$ROOT/android-native/TheFeedNativePlugin.kt" "$JAVA/TheFeedNativePlugin.kt"
python - "$APP/src/main/java/ir/pasargad/messenger/MainActivity.java" "$APP/build.gradle" <<'PY'
from pathlib import Path
import re, sys
activity=Path(sys.argv[1])
if not activity.exists():
    raise SystemExit(f'MainActivity not found: {activity}')
s=activity.read_text()
if 'registerPlugin(TheFeedNativePlugin.class)' not in s:
    s=s.replace('public class MainActivity extends BridgeActivity {',
'''public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(TheFeedNativePlugin.class);
        super.onCreate(savedInstanceState);
    }''')
activity.write_text(s)
gradle=Path(sys.argv[2])
g=gradle.read_text()
if "implementation files('libs/thefeed-mobile.aar')" not in g:
    marker='dependencies {'
    if marker not in g:
        raise SystemExit('Gradle dependencies block not found')
    g=g.replace(marker, marker+"\n    implementation files('libs/thefeed-mobile.aar')",1)
gradle.write_text(g)
PY
test -s "$APP/libs/thefeed-mobile.aar"
echo "TheFeed native bridge and AAR are wired into the generated Android project."
