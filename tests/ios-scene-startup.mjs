import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const plist = createRequire(import.meta.url)('plist');
const read = name => readFileSync(new URL('../ios/App/' + name, import.meta.url), 'utf8');
const info = plist.parse(read('App/Info.plist'));
const source = read('App/AppDelegate.swift');

test('iOS launches one storyboard-backed scene with the Capacitor root controller', () => {
  const manifest = info.UIApplicationSceneManifest;
  assert.ok(manifest, 'Missing scene manifest can terminate the app at launch (build 110)');
  assert.equal(manifest.UIApplicationSupportsMultipleScenes, false);
  const configs = manifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication;
  assert.equal(configs.length, 1);
  const scene = configs[0];
  assert.equal(scene.UISceneDelegateClassName, '$(PRODUCT_MODULE_NAME).SceneDelegate');
  assert.equal(scene.UISceneStoryboardFile, 'Main');
  assert.equal(info.UIMainStoryboardFile, undefined);
  assert.equal(info.UILaunchStoryboardName, 'LaunchScreen');
  const storyboard = read('App/Base.lproj/' + scene.UISceneStoryboardFile + '.storyboard');
  const root = storyboard.match(/initialViewController="([^"]+)"/)[1];
  assert.ok(storyboard.match(/<viewController [^>]+>/g).some(tag =>
    tag.includes('id="' + root + '"') && tag.includes('customClass="MainViewController"')));
  assert.match(read('App.xcodeproj/project.pbxproj'), /AppDelegate\.swift in Sources/);
  assert.match(source, /class SceneDelegate: UIResponder, UIWindowSceneDelegate\s*\{\s*var window: UIWindow\?/);
  assert.doesNotMatch(source, /UIWindow\(|UIStoryboard\(|makeKeyAndVisible\(/);
});

test('Cold and warm URLs, universal links and notification taps reach Capacitor', () => {
  const [app, scene] = source.split('class SceneDelegate:');
  assert.match(app, /LiveActivityTokenObserver\.shared\.start\(\)/);
  assert.match(app, /\.capacitorDidRegisterForRemoteNotifications/);
  assert.match(app, /\.capacitorDidFailToRegisterForRemoteNotifications/);
  assert.ok(scene);
  assert.match(scene, /willConnectTo[\s\S]*openURLContexts: connectionOptions\.urlContexts/);
  assert.match(scene, /connectionOptions\.userActivities[\s\S]*continue: activity/);
  assert.match(scene, /openURLContexts URLContexts:[\s\S]*ApplicationDelegateProxy\.shared\.application\(app, open: url/);
  assert.match(scene, /continue userActivity:[\s\S]*ApplicationDelegateProxy\.shared\.application\([\s\S]*continue: userActivity/);
  assert.match(scene, /connectionOptions\.notificationResponse[\s\S]*loadViewIfNeeded\(\)[\s\S]*notificationRouter\.userNotificationCenter\([\s\S]*didReceive: response/);
});
