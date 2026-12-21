#!/usr/bin/env bash
# Only the ephemeral hosted runner for this internal build may import signing material.
set -euo pipefail
[[ "${GITHUB_REPOSITORY:-}" == "EmirKP/letsgo2travel" &&
   "${GITHUB_REF:-}" == "refs/heads/release/github-internal-144-140" &&
   "${RUNNER_ENVIRONMENT:-}" == "github-hosted" && "${RUNNER_OS:-}" == "macOS" ]] || exit 1
: "${P12_BASE64:?Missing distribution certificate}" "${P12_PASSWORD:?Missing certificate password}"
: "${APP_PROFILE_BASE64:?Missing app profile}" "${WIDGET_PROFILE_BASE64:?Missing widget profile}"
umask 077
work="$(mktemp -d "$RUNNER_TEMP/sign.XXXXXXXX")"
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
cleanup() {
  rm -f "$work/sign.p12" "$work/app" "$work/widget" "$work/keychain.log" "$work/sign.log" "$work/build.log"
  if [[ -n "${app_profile:-}" ]]; then rm -f "$app_profile"; fi
  if [[ -n "${widget_profile:-}" ]]; then rm -f "$widget_profile"; fi
}
trap cleanup EXIT

install_profile() {
  local src="$1" expected="$2" id target
  id="$(security cms -D -i "$src" | python3 -c '
import datetime as dt, plistlib, sys, uuid
profile = plistlib.loads(sys.stdin.buffer.read())
attrs = profile["Entitlements"]
team, = profile["TeamIdentifier"]
if (attrs["application-identifier"] != team+"."+sys.argv[1]
        or attrs.get("get-task-allow") or profile.get("ProvisionedDevices")
        or profile.get("ProvisionsAllDevices")
        or profile["ExpirationDate"] <= dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)):
    raise SystemExit("Expected an unexpired App Store profile for this target")
if sys.argv[1].endswith(".app") and (attrs.get("aps-environment") != "production"
        or "Default" not in attrs.get("com.apple.developer.applesignin", [])):
    raise SystemExit("Missing Apple sign-in or push entitlement")
print(str(uuid.UUID(profile["UUID"])).upper())
' "$expected")" || return 1
  target="$profiles/$id.mobileprovision"
  [[ ! -e "$target" ]] || return 1
  install -m 600 "$src" "$target" || return 1
  printf '%s' "$target"
}
printf '%s' "$P12_BASE64" | base64 -D > "$work/sign.p12"
printf '%s' "$APP_PROFILE_BASE64" | base64 -D > "$work/app"
printf '%s' "$WIDGET_PROFILE_BASE64" | base64 -D > "$work/widget"
unset P12_BASE64 APP_PROFILE_BASE64 WIDGET_PROFILE_BASE64
echo 'Checking App Store profiles for both bundle identifiers'
app_profile="$(install_profile "$work/app" tr.com.letsgo2travel.app)"
widget_profile="$(install_profile "$work/widget" tr.com.letsgo2travel.app.FlightActivityWidget)"
echo 'Preparing the temporary signing keychain'
keychain initialize >"$work/keychain.log" 2>&1
keychain add-certificates --certificate "$work/sign.p12" --certificate-password '@env:P12_PASSWORD' >>"$work/keychain.log" 2>&1
unset P12_PASSWORD
echo 'Matching signing settings to the app and widget'
xcode-project use-profiles --project ios/App/App.xcodeproj \
  --profile "$app_profile" --profile "$widget_profile" --archive-method app-store \
  --custom-export-options '{"manageAppVersionAndBuildNumber":false}' >"$work/sign.log" 2>&1
echo 'Archiving and exporting the signed package'
(cd ios/App && xcode-project build-ipa --project App.xcodeproj --scheme App) >"$work/build.log" 2>&1
shopt -s nullglob
ipas=(ios/App/build/ios/ipa/*.ipa)
[[ ${#ipas[@]} == 1 ]] || exit 1
ditto -xk "${ipas[0]}" "$work/verify"
echo 'Verifying the exported code signature'
codesign --verify --deep --strict "$work/verify/Payload/App.app"
echo 'Signed the iOS app and flight widget.'
