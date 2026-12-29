"""Check the compiled scene and two foreground launches on a disposable CI iPhone."""
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
import time


def sim(*args, timeout=60):
    return subprocess.check_output(["xcrun", "simctl", *args], text=True, timeout=timeout).strip()


def check_scene(app):
    with (app / "Info.plist").open("rb") as f:
        info = plistlib.load(f)
    manifest = info["UIApplicationSceneManifest"]
    scene, = manifest["UISceneConfigurations"]["UIWindowSceneSessionRoleApplication"]
    if (manifest["UIApplicationSupportsMultipleScenes"] or
            scene["UISceneDelegateClassName"] != "App.SceneDelegate" or
            scene["UISceneStoryboardFile"] != "Main" or not list(app.rglob("Main.storyboardc"))):
        raise RuntimeError("Missing or invalid iOS scene in the compiled app")
    print("Compiled scene verified:", scene["UISceneDelegateClassName"], info["CFBundleVersion"], flush=True)
    return info["CFBundleIdentifier"]


def smoke(udid, derived):
    sim("boot", udid)
    # A cold Release build on the hosted Intel Mac can exceed 25 minutes.
    # The simulator install, startup and process checks have separate limits.
    subprocess.run(["xcodebuild", "-quiet", "-project", "ios/App/App.xcodeproj", "-scheme", "App",
                    "-configuration", "Release", "-sdk", "iphonesimulator", "-destination", "id=" + udid,
                    "-derivedDataPath", derived, "ONLY_ACTIVE_ARCH=YES", "build"], check=True, timeout=50 * 60)
    app = Path(derived) / "Build/Products/Release-iphonesimulator/App.app"
    bundle = check_scene(app)
    share = app / "PlugIns/TravelShare.appex"
    with (share / "Info.plist").open("rb") as f:
        extension = plistlib.load(f)
    if (extension["CFBundleIdentifier"] != bundle + ".TravelShare" or
            extension["NSExtension"]["NSExtensionPointIdentifier"] != "com.apple.share-services" or
            not (share / extension["CFBundleExecutable"]).is_file()):
        raise RuntimeError("Missing or invalid iOS sharing extension")
    print("Share extension verified in simulator app", flush=True)
    sim("bootstatus", udid, timeout=180)
    sim("install", udid, str(app), timeout=120)
    for attempt in ("first", "relaunch"):
        result = sim("launch", udid, bundle)
        match = re.search(re.escape(bundle) + r":\s*(\d+)", result)
        if not match:
            raise RuntimeError("Could not identify the running app")
        pid = int(match[1])
        for _ in range(12):
            time.sleep(1)
            os.kill(pid, 0)  # Probe the exact process. A launch-time SIGTRAP fails this check.
        sim("io", udid, "screenshot", "ios-scene-" + attempt + ".png")
        print("iOS scene startup OK:", attempt, "alive for 12 seconds", flush=True)
        sim("terminate", udid, bundle)


def available_devices():
    # CoreSimulator may still be starting on a fresh Mac. Only retry discovery,
    # before creating a simulator or running any build or launch checks.
    try:
        listing = sim("list", "devices", "available", "-j")
    except subprocess.TimeoutExpired:
        print("CoreSimulator discovery timed out. Retrying device discovery once.", flush=True)
        listing = sim("list", "devices", "available", "-j", timeout=180)
    return json.loads(listing)["devices"]


if __name__ == "__main__":
    devices = available_devices()
    phones = [(tuple(map(int, runtime.split("iOS-")[1].split("-"))), device["name"] == "iPhone 16",
               runtime, device["deviceTypeIdentifier"])
              for runtime, items in devices.items() if re.search(r"\.iOS-\d+(-\d+)*$", runtime)
              for device in items if device["name"].startswith("iPhone") and device.get("deviceTypeIdentifier")]
    if not phones:
        raise RuntimeError("No available iPhone simulator runtime")
    _, _, runtime, model = max(phones)
    print("Release launch check:", runtime, model, flush=True)
    udid = sim("create", "LetsGo2TravelLaunch", model, runtime)
    try:
        with tempfile.TemporaryDirectory() as derived:
            smoke(udid, derived)
    finally:
        subprocess.run(["xcrun", "simctl", "shutdown", udid], check=False, timeout=60)
        sim("delete", udid)
