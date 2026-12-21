#!/usr/bin/env bash
# Only the ephemeral hosted runner for this internal build may import signing material.
set -euo pipefail
[[ "${GITHUB_REPOSITORY:-}" == "EmirKP/letsgo2travel" &&
   "${GITHUB_REF:-}" == "refs/heads/release/github-internal-144-140" &&
   "${RUNNER_ENVIRONMENT:-}" == "github-hosted" && "${RUNNER_OS:-}" == "macOS" ]] || exit 1
: "${P12_BASE64:?Missing distribution certificate}" "${P12_PASSWORD:?Missing certificate password}"
: "${APP_PROFILE_BASE64:?Missing app profile}" "${WIDGET_PROFILE_BASE64:?Missing widget profile}"
: "${SHARE_PROFILE_BASE64:?Missing share profile}"
umask 077
work="$(mktemp -d "$RUNNER_TEMP/sign.XXXXXXXX")"
keychain="$work/signing.keychain-db"
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mobile_profiles="$HOME/Library/MobileDevice/Provisioning Profiles"
mkdir -p "$profiles" "$mobile_profiles"
cleanup() {
  if [[ -e "$keychain" ]]; then security delete-keychain "$keychain" >/dev/null 2>&1 || true; fi
  rm -f "$work/sign.p12" "$work/app" "$work/widget" "$work/share" "$work/keychain.log" "$work/sign.log" "$work/build.log"
  if [[ -n "${app_profile:-}" ]]; then rm -f "$app_profile"; fi
  if [[ -n "${share_profile:-}" ]]; then rm -f "$share_profile"; fi
  if [[ -n "${share_copy:-}" ]]; then rm -f "$share_copy"; fi
  if [[ -n "${widget_profile:-}" ]]; then rm -f "$widget_profile"; fi
  if [[ -n "${app_copy:-}" ]]; then rm -f "$app_copy"; fi
  if [[ -n "${widget_copy:-}" ]]; then rm -f "$widget_copy"; fi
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
if str(uuid.UUID(profile["UUID"])) != profile["UUID"].lower():
    raise SystemExit("Malformed profile identifier")
print(profile["UUID"])
' "$expected")" || return 1
  target="$profiles/$id.mobileprovision"
  [[ ! -e "$target" ]] || return 1
  install -m 600 "$src" "$target" || return 1
  printf '%s' "$target"
}
printf '%s' "$P12_BASE64" | base64 -D > "$work/sign.p12"
printf '%s' "$APP_PROFILE_BASE64" | base64 -D > "$work/app"
printf '%s' "$WIDGET_PROFILE_BASE64" | base64 -D > "$work/widget"
printf '%s' "$SHARE_PROFILE_BASE64" | base64 -D > "$work/share"
unset P12_BASE64 APP_PROFILE_BASE64 WIDGET_PROFILE_BASE64 SHARE_PROFILE_BASE64
echo 'Checking App Store profiles for all three bundle identifiers'
app_profile="$(install_profile "$work/app" tr.com.letsgo2travel.app)"
widget_profile="$(install_profile "$work/widget" tr.com.letsgo2travel.app.FlightActivityWidget)"
share_profile="$(install_profile "$work/share" tr.com.letsgo2travel.app.TravelShare)"
# Some Xcode tools still consult the MobileDevice location. Keep Apple's original
# profile identifiers in both locations and never replace a pre-existing profile.
if [[ ! "$profiles" -ef "$mobile_profiles" ]]; then
  [[ ! -e "$mobile_profiles/${app_profile##*/}" && ! -e "$mobile_profiles/${widget_profile##*/}" ]] || exit 1
  [[ ! -e "$mobile_profiles/${share_profile##*/}" ]] || exit 1
  share_copy="$mobile_profiles/${share_profile##*/}"
  install -m 600 "$share_profile" "$share_copy"
  app_copy="$mobile_profiles/${app_profile##*/}"
  widget_copy="$mobile_profiles/${widget_profile##*/}"
  install -m 600 "$app_profile" "$app_copy"
  install -m 600 "$widget_profile" "$widget_copy"
fi
echo 'Preparing the temporary signing keychain'
pass="$(openssl rand -hex 32)"
security create-keychain -p "$pass" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$pass" "$keychain"
security list-keychains -d user -s "$keychain"
curl --fail --silent --show-error --retry 2 --max-time 45 -o "$work/wwdr.cer" https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer
echo "dcf21878c77f4198e4b4614f03d696d89c66c66008d4244e1b99161aac91601f  $work/wwdr.cer" | shasum -a 256 -c -
security import "$work/wwdr.cer" -k "$keychain" >"$work/keychain.log" 2>&1
security import "$work/sign.p12" -k "$keychain" -P "$P12_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security >>"$work/keychain.log" 2>&1
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$keychain" >>"$work/keychain.log" 2>&1
unset pass P12_PASSWORD
echo 'Matching signing settings to the app and widget'
security cms -D -i "$app_profile" >"$work/app.plist"
security cms -D -i "$widget_profile" >"$work/widget.plist"
security cms -D -i "$share_profile" >"$work/share.plist"
python3 scripts/github-ios-export.py "$work"
plutil -convert json -o - "$work/export.plist" | tr -d '[:space:]' | grep -q '"manageAppVersionAndBuildNumber":false'
run_xcode() {
  local code
  xcodebuild "$@" >"$work/build.log" 2>&1 || {
    code=$?
    # Keep the macOS log local. Only short, redacted diagnostic lines can leave this runner.
    python3 - "$work/build.log" <<'PY'
import re, sys
for line in open(sys.argv[1], errors='replace'):
    if not re.search(r'error:|error exportArchive|errSec|unable to build chain|fatal error|requires a provisioning profile|Command CodeSign failed', line, re.I):
        continue
    if re.search(r'keychain-password|PRIVATE KEY|PASSWORD|secret|token|Authorization|https?://', line, re.I):
        continue
    line = re.sub(r'Apple Distribution: [^"]+', 'Apple Distribution', line)
    line = re.sub(r'\S+@\S+|\b[A-Z0-9]{10}\b|[a-zA-Z0-9+/_=-]{25,}', '[redacted]', line)
    print('Xcode |', line.strip()[:350])
PY
    return "$code"
  }
}
echo 'Archiving for iPhone'
run_xcode -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/App.xcarchive" archive
echo 'Exporting the signed package'
run_xcode -exportArchive -archivePath "$work/App.xcarchive" -exportOptionsPlist "$work/export.plist" \
  -exportPath "$PWD/ios/App/build/ios/ipa"
shopt -s nullglob
ipas=(ios/App/build/ios/ipa/*.ipa)
[[ ${#ipas[@]} == 1 ]] || exit 1
ditto -xk "${ipas[0]}" "$work/verify"
echo 'Verifying the exported code signature'
codesign --verify --deep --strict "$work/verify/Payload/App.app"
for binary in "$work/verify/Payload/App.app" "$work/verify/Payload/App.app/PlugIns/TravelShare.appex"; do
  codesign -d --entitlements :- "$binary" 2>/dev/null | python3 -c '
import plistlib,sys
ent = plistlib.loads(sys.stdin.buffer.read())
groups = ent["keychain-access-groups"]
expected = ent["com.apple.developer.team-identifier"] + ".tr.com.letsgo2travel.app.place-inbox"
with open(sys.argv[1] + "/Info.plist", "rb") as info:
    configured = plistlib.load(info).get("PlaceInboxGroup")
if groups[0] != ent["application-identifier"] or expected not in groups or configured != expected:
    raise SystemExit("Missing private or shared keychain access")
' "$binary"
done
echo 'Signed the iOS app, flight widget and share extension.'
