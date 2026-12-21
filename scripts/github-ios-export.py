"""Assign one exact App Store profile to each Release target in the disposable Mac checkout."""
from pathlib import Path
import os
import plistlib
import re
import subprocess
import sys
import uuid

from cryptography import x509
from cryptography.hazmat.primitives import hashes


def configure(work, project, entitlements):
    bundle = "tr.com.letsgo2travel.app"
    expected = {"app": bundle, "widget": bundle + ".FlightActivityWidget", "share": bundle + ".TravelShare"}
    profiles = {}
    profile_ids = {}
    teams, certs = set(), set()
    for name, target in expected.items():
        profile = plistlib.loads((work / (name + ".plist")).read_bytes())
        team, = profile["TeamIdentifier"]
        certificate, = profile["DeveloperCertificates"]
        if not re.fullmatch("[A-Z0-9]{10}", team) or profile["Entitlements"]["application-identifier"] != team + "." + target:
            raise ValueError("Wrong release profile")
        teams.add(team)
        certs.add(certificate)
        if name in ("app", "share") and team + ".*" not in profile["Entitlements"].get("keychain-access-groups", []):
            raise ValueError("Missing shared inbox access")
        expected_name = "L2T GH internal 144 142 Share" if name == "share" else "L2T GH internal 144 140 " + name.capitalize()
        if profile["Name"] != expected_name:
            raise ValueError("Unexpected profile name")
        if str(uuid.UUID(profile["UUID"])) != profile["UUID"].lower():
            raise ValueError("Malformed profile identifier")
        profiles[target] = profile["Name"]
        profile_ids[target] = profile["UUID"]
    team, = teams
    leaf, = certs
    # macOS identifies code-signing certificates by this fingerprint.
    identity = x509.load_der_x509_certificate(leaf).fingerprint(hashes.SHA1()).hex().upper()
    identities = subprocess.check_output(["security", "find-identity", "-v", "-p", "codesigning"], text=True)
    if identity not in identities.upper():
        raise ValueError("Profiles lack a matching identity in the CI keychain")

    changed = set()

    def sign(match):
        block = match[0]
        target = re.search(r"\bPRODUCT_BUNDLE_IDENTIFIER = ([\w.]+);", block)
        if not target or target[1] not in profiles:
            return block
        target = target[1]
        if target in changed or block.count("CODE_SIGN_STYLE = Automatic;") != 1:
            raise ValueError("Ambiguous Release signing settings")
        changed.add(target)
        settings = [
            "CODE_SIGN_STYLE = Manual;",
            'CODE_SIGN_IDENTITY = "Apple Distribution";',
            '"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution";',
            f"DEVELOPMENT_TEAM = {team};",
            f'PROVISIONING_PROFILE = "{profile_ids[target]}";',
            f'PROVISIONING_PROFILE_SPECIFIER = "{profiles[target]}";',
        ]
        return block.replace("CODE_SIGN_STYLE = Automatic;", "\n\t\t\t\t".join(settings))

    text = re.sub(r"/\* Release \*/ = \{\s*isa = XCBuildConfiguration;.*?name = Release;\s*\};",
                  sign, project.read_text(encoding="utf-8"), flags=re.DOTALL)
    if changed != set(profiles):
        raise ValueError("Did not match all three Release targets")
    # Keep development entitlements untouched for simulator and development builds.
    release_entitlements = plistlib.loads(entitlements.read_bytes())
    release_entitlements["aps-environment"] = "production"
    archived = entitlements.with_name("AppStore.entitlements")
    if text.count("CODE_SIGN_ENTITLEMENTS = App/App.entitlements;") != 2 or archived.exists():
        raise ValueError("Unexpected entitlement setup")
    text = text.replace("CODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n\t\t\t\tCODE_SIGN_STYLE = Manual;",
                        "CODE_SIGN_ENTITLEMENTS = App/AppStore.entitlements;\n\t\t\t\tCODE_SIGN_STYLE = Manual;")
    if text.count("CODE_SIGN_ENTITLEMENTS = App/AppStore.entitlements;") != 1:
        raise ValueError("The application must have exactly one signed target configuration")
    archived.write_bytes(plistlib.dumps(release_entitlements))
    project.write_text(text, encoding="utf-8")
    options = {"method": "app-store-connect", "destination": "export", "teamID": team,
               "signingStyle": "manual", "signingCertificate": identity, "provisioningProfiles": profiles,
               "manageAppVersionAndBuildNumber": False}
    (work / "export.plist").write_bytes(plistlib.dumps(options))


if __name__ == "__main__":
    if (os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or sys.platform != "darwin"
            or os.environ.get("GITHUB_REF") != "refs/heads/release/github-internal-144-140"):
        raise SystemExit("This helper runs only on the dedicated release Mac")
    configure(Path(sys.argv[1]), Path("ios/App/App.xcodeproj/project.pbxproj"), Path("ios/App/App/App.entitlements"))
