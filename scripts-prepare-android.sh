#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
MANIFEST="$ROOT/android/app/src/main/AndroidManifest.xml"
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
p.write_text(s)
PY
"$ROOT/scripts-copy-android-res.sh"
