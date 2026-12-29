import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const plist = createRequire(import.meta.url)('plist');
const read = p => readFileSync('ios/App/'+p, 'utf8');
const project = read('App.xcodeproj/project.pbxproj');
const info = name => plist.parse(read(name+'/Info.plist'));

test('LetsGo2Travel is embedded as an iOS sharing destination for text and one web link',()=>{
  const ext=info('TravelShare');
  assert.equal(ext.CFBundleDisplayName,'LetsGo2Travel');
  assert.equal(ext.CFBundleDisplayName,info('App').CFBundleDisplayName);
  assert.doesNotMatch(read('TravelShare/ShareViewController.swift'),/lg2t/i);
  assert.equal(ext.NSExtension.NSExtensionPointIdentifier,'com.apple.share-services');
  assert.equal(ext.NSExtension.NSExtensionPrincipalClass,'$(PRODUCT_MODULE_NAME).ShareViewController');
  assert.deepEqual(ext.NSExtension.NSExtensionAttributes.NSExtensionActivationRule,
    {NSExtensionActivationDictionaryVersion:2,NSExtensionActivationSupportsWebURLWithMaxCount:1,NSExtensionActivationSupportsText:true});
  const ids=[...project.matchAll(/^\t\t([0-9A-F]{24}) (?:\/\*.*?\*\/ )?= /gm)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const id of project.match(/\bFB[A-F0-9]{22}\b/g)) assert.ok(ids.includes(id));
  for(const [text,count] of [['TravelShare.appex in Embed Foundation Extensions',2],['ShareInbox.swift in Sources',4],
    ['ShareViewController.swift in Sources',2],['TravelSharePlugin.swift in Sources',2],['PrepCalendarPlugin.swift in Sources',2],
    ['PRODUCT_BUNDLE_IDENTIFIER = tr.com.letsgo2travel.app.TravelShare;',2]]) assert.equal(project.split(text).length-1,count);
});

test('private keychain stays first, dedicated group shared with extension only',()=>{
  const group = '$(AppIdentifierPrefix)tr.com.letsgo2travel.app.place-inbox';
  for(const name of ['App','TravelShare']){
    const entitlements=plist.parse(read(name+'/'+name+'.entitlements'));
    assert.equal(info(name).PlaceInboxGroup,group);
    assert.deepEqual(entitlements['keychain-access-groups'],['$(AppIdentifierPrefix)tr.com.letsgo2travel.app'+(name==='App'?'':'.TravelShare'),group]);
  }
  assert.equal(info('FlightActivityWidget').PlaceInboxGroup,undefined);
  assert.match(read('TravelShare/ShareInbox.swift'),/kSecAttrAccessibleWhenUnlockedThisDeviceOnly/);
  assert.doesNotMatch(read('TravelShare/ShareViewController.swift'),/UIApplication\.shared|URLSession|pasteboard/i);
  for(const name of ['TravelShare','PrepCalendar']) assert.ok(read('App/MainViewController.swift').includes('registerPluginInstance('+name+'Plugin())'));
});

test('iOS matches the reviewed creation time and deletes only the inspected keychain record, not a new copy at the same key',()=>{
  const plugin=read('App/TravelSharePlugin.swift');
  const inbox=read('TravelShare/ShareInbox.swift');
  assert.match(plugin,/call\.getValue\("createdAt"\)/);
  assert.match(plugin,/ShareInbox\.remove\(id, owner: owner, createdAt: createdAt\)/);
  assert.match(plugin,/"changed"/);
  const method=inbox.slice(inbox.indexOf('static func remove('),inbox.indexOf('static func clear('));
  assert.match(method,/createdAt: Int64\? = nil/);
  assert.match(inbox,/func matchesReview\([\s\S]*guard item\.owner == owner, item\.id == id[\s\S]*return createdAt == nil \|\| createdAt == item\.createdAt/);
  assert.match(method,/current\(\) == owner[\s\S]*kSecReturnPersistentRef[\s\S]*SecItemCopyMatching[\s\S]*kSecValuePersistentRef[\s\S]*guard try matchesReview\(item, id: id, owner: owner, createdAt: createdAt\)[\s\S]*current\(\) == owner[\s\S]*kSecValuePersistentRef as String: reference[\s\S]*SecItemDelete/);
  assert.doesNotMatch(method,/try delete\(/);
});
