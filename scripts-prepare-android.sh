#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
MANIFEST="$ROOT/android/app/src/main/AndroidManifest.xml"
RES="$ROOT/android/app/src/main/res"
python - "$MANIFEST" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
s=p.read_text()
permissions=[
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
]
for permission in permissions:
    tag=f'<uses-permission android:name="{permission}" />'
    if tag not in s:
        s=s.replace('<application', f'    {tag}\n    <application', 1)
app_start=s.find('<application')
if app_start < 0:
    raise SystemExit('Android application element was not found')
app_end=s.find('>', app_start)
app=s[app_start:app_end]
for attr, value in [('android:icon', '@mipmap/ic_launcher'), ('android:roundIcon', '@mipmap/ic_launcher_round')]:
    if attr not in app:
        app += f' {attr}="{value}"'
s=s[:app_start] + app + s[app_end:]
p.write_text(s)
PY
"$ROOT/scripts-copy-android-res.sh"
# Capacitor creates a default drawable-v24 foreground vector during `cap add`.
# Remove it so the repository's Pasargad foreground bitmap is used by adaptive icons.
rm -f "$RES/drawable-v24/ic_launcher_foreground.xml"
python - "$ROOT/android/app/build.gradle" "${ANDROID_VERSION_CODE:-17}" <<'PY'
from pathlib import Path
import re, sys
p=Path(sys.argv[1])
s=p.read_text()
code=int(sys.argv[2])
if code < 1:
    raise SystemExit('ANDROID_VERSION_CODE must be positive')
s, n = re.subn(r'versionCode\\s+\\d+', f'versionCode {code}', s, count=1)
if n != 1:
    raise SystemExit('Could not locate generated Android versionCode')
s, n = re.subn(r'versionName\\s+"[^"]+"', f'versionName "1.0.{code}"', s, count=1)
if n != 1:
    raise SystemExit('Could not locate generated Android versionName')
p.write_text(s)
PY
echo "Pasargad launcher icons, permissions and update version $ANDROID_VERSION_CODE are ready."
