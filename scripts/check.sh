#!/usr/bin/env bash
# The same verification path runs locally, in CI and before a release.
set -euo pipefail
cd "$(dirname "$0")/.."
unset SIGNING_KEYSTORE_BASE64 SIGNING_KEYSTORE_FILE SIGNING_KEYSTORE_PASSWORD SIGNING_KEY_ALIAS SIGNING_KEY_PASSWORD BU_CLIENT_ID
if [[ -x /usr/bin/python3 ]]; then
    /usr/bin/python3 -B scripts/check_repo.py
else
    python3 -B scripts/check_repo.py
fi
cd android
./gradlew test lintDebug assembleDebug assembleDebugAndroidTest :tv:testApks :tv:bundleCli
