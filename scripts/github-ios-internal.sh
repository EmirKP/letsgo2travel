#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_REPOSITORY:-}" == "EmirKP/letsgo2travel" &&
   "${GITHUB_REF:-}" == "refs/heads/release/github-internal-144-140" &&
   "${GITHUB_ACTOR:-}" == "EmirKP" && "${GITHUB_TRIGGERING_ACTOR:-}" == "EmirKP" &&
   "${GITHUB_RUN_ATTEMPT:-}" == 1 && "${RUNNER_ENVIRONMENT:-}" == "github-hosted" &&
   "${RUNNER_OS:-}" == "macOS" ]] || exit 1
: "${APP_STORE_CONNECT_PRIVATE_KEY:?Missing Apple key}" "${APP_STORE_CONNECT_KEY_IDENTIFIER:?Missing key ID}"
: "${APP_STORE_CONNECT_ISSUER_ID:?Missing issuer ID}"
umask 077
shopt -s nullglob
ipas=(ios/App/build/ios/ipa/*.ipa)
[[ ${#ipas[@]} == 1 ]] || { echo 'Expected exactly one signed IPA.' >&2; exit 1; }
python3 - "${ipas[0]}" <<'PY'
import plistlib, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as ipa:
    for path, bundle in [
        ("Payload/App.app/", "tr.com.letsgo2travel.app"),
        ("Payload/App.app/PlugIns/TravelShare.appex/", "tr.com.letsgo2travel.app.TravelShare"),
        ("Payload/App.app/PlugIns/FlightActivityWidget.appex/", "tr.com.letsgo2travel.app.FlightActivityWidget")
    ]:
        info = plistlib.loads(ipa.read(path+"Info.plist"))
        if (info["CFBundleIdentifier"] != bundle or info["CFBundleVersion"] != "145"
                or info["CFBundleShortVersionString"] != "1.4.4"
                or not ipa.read(path+"_CodeSignature/CodeResources") or not ipa.read(path+"embedded.mobileprovision")):
            raise SystemExit("Wrong or unsigned 1.4.4 (145) target")
PY
latest="$(app-store-connect get-latest-testflight-build-number 6798807237 --platform IOS --log-stream stderr --no-color)"
[[ "$latest" =~ ^[1-9][0-9]{0,8}$ && "$latest" -lt 145 ]] || { echo 'Apple build number is unavailable or already used.' >&2; exit 1; }
# The internal group already receives all builds. No review, invitation or metadata changes.
app-store-connect publish --path "${ipas[0]}"
export LETSGO_EXPECTED_TESTFLIGHT_BUILD_NUM=145
verify="$PWD/scripts/verify-testflight-current.py"
for attempt in {1..52}; do
  # The verifier deliberately creates (and never overwrites) its JSON report.
  report="$(mktemp -d "$RUNNER_TEMP/verify.XXXXXXXX")"
  if (cd "$report" && python3 "$verify"); then exit 0; fi
  if [[ "$attempt" != 52 ]]; then sleep 45; fi
done
echo 'Uploaded, but Apple has not confirmed internal tester access. Check Apple before retrying.' >&2
exit 1
