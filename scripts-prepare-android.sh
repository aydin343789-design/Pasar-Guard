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
for attr, value in [
    ('android:icon', '@mipmap/ic_launcher'),
    ('android:roundIcon', '@mipmap/ic_launcher_round'),
    ('android:allowBackup', 'false'),
    ('android:fullBackupContent', 'false'),
]:
    if attr not in app:
        app += f' {attr}="{value}"'
s=s[:app_start] + app + s[app_end:]
p.write_text(s)
PY
"$ROOT/scripts-copy-android-res.sh"

# Reuse Capacitor's existing FileProvider and add the app-private download directory.
python - "$RES/xml/file_paths.xml" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
p.parent.mkdir(parents=True, exist_ok=True)
if p.exists():
    s=p.read_text()
else:
    s='<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android">\n</paths>\n'
entry='<external-files-path name="pasargad_downloads" path="Download/" />'
if entry not in s:
    s=s.replace('</paths>', f'    {entry}\n</paths>')
p.write_text(s)
PY

# Capacitor creates a default drawable-v24 foreground vector during `cap add`.
# Remove it so the repository's Pasargad foreground bitmap is used by adaptive icons.
rm -f "$RES/drawable-v24/ic_launcher_foreground.xml"
echo "Pasargad launcher icons and Android permissions are ready."

# Give every release its own version so the in-app update check knows what is installed.
BUILD_NUMBER="${VITE_RELEASE_NUMBER:-${GITHUB_RUN_NUMBER:-0}}"
if [[ "$BUILD_NUMBER" =~ ^[0-9]+$ ]] && (( BUILD_NUMBER > 1 )); then
  sed -i -E "s/versionCode [0-9]+/versionCode ${BUILD_NUMBER}/; s/versionName \"[^\"]*\"/versionName \"1.0.${BUILD_NUMBER}\"/" "$ROOT/android/app/build.gradle"
  echo "Android versionCode set to ${BUILD_NUMBER}."
fi
