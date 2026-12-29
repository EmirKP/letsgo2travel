import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync('android/app/src/main/' + name, 'utf8');
const java = name => read('java/tr/com/letsgo2travel/app/' + name + '.java');

test('Android shares enter LetsGo2Travel through a separate text-only activity', () => {
  const manifest = read('AndroidManifest.xml');
  const targets = [...manifest.matchAll(/<activity\b[^>]*>[\s\S]*?<\/activity>/g)]
    .map(match => match[0]).filter(target => /android.intent.action.SEND/.test(target));
  assert.equal(targets.length, 1);
  assert.match(targets[0], /android:name="\.TravelShareActivity"/);
  assert.match(targets[0], /android:exported="true"/);
  assert.match(targets[0], /android:label="@string\/app_name"/);
  assert.match(read('res/values/strings.xml'), /<string name="app_name">LetsGo2Travel<\/string>/);
  assert.deepEqual([...targets[0].matchAll(/android:mimeType="([^"]+)"/g)].map(match => match[1]), ['text/plain']);
  assert.doesNotMatch(targets[0], /BROWSABLE|SEND_MULTIPLE|action\.VIEW/);
  const activity = java('TravelShareActivity');
  assert.match(activity, /save\.setOnClickListener/);
  assert.doesNotMatch(activity + java('SharedPlaceLink'), /coerceToText\(|getContentResolver\(|startActivity\(|URLConnection|WebView|android\.util\.Log/);
});

test('Android travel inbox matches the existing Capacitor owner and refresh contract', () => {
  assert.match(java('MainActivity'), /registerPlugin\(TravelSharePlugin\.class\)/);
  const plugin = java('TravelSharePlugin');
  assert.match(plugin, /@CapacitorPlugin\(name = "TravelShare"\)/);
  assert.deepEqual([...plugin.matchAll(/@PluginMethod\s+public void (\w+)\(/g)].map(m => m[1]).sort(),
    ['clearInbox', 'list', 'remove', 'setOwner']);
  assert.match(plugin, /notifyListeners\("inboxChanged", new JSObject\(\)\)/);
  for (const file of ['backup_rules', 'data_extraction_rules']) {
    assert.match(read('res/xml/' + file + '.xml'), /exclude domain="database" path="\."/);
  }
});

test('Android verifies the reviewed millisecond timestamp and checks the owner inside the delete transaction',()=>{
  const plugin=java('TravelSharePlugin'),inbox=java('TravelShareInbox');
  assert.match(plugin,/getData\(\)\.has\("createdAt"\)/);
  assert.match(plugin,/getData\(\)\.opt\("createdAt"\)/);
  assert.match(plugin,/inbox\.remove\(owner, call\.getString\("id"\), createdAt\)/);
  assert.match(plugin,/put\("changed", true\)/);
  assert.match(inbox,/void remove\(String owner, String id\)\s*\{\s*remove\(owner, id, null\)/);
  const guard=inbox.slice(inbox.indexOf('boolean remove(String owner'),inbox.indexOf('void clear(String owner'));
  assert.match(guard,/beginTransaction\(\)[\s\S]*check\(owner\)[\s\S]*delete\("links", "owner=\? AND id=\? AND created=\?"[\s\S]*setTransactionSuccessful\(\)[\s\S]*endTransaction\(\)/);
  assert.match(guard,/new String\[\]\{owner, id, Long\.toString\(createdAt\)\}/);
});

test('All Android share dialog messages are localized in the four app languages', () => {
  const names = locale => {
    const text = read('res/values' + locale + '/travel_share.xml');
    assert.doesNotMatch(text, /lg2t/i);
    return [...text.matchAll(/<string name="(share_\w+)">[^<]+<\/string>/g)].map(match => match[1]).sort();
  };
  assert.ok(names('').includes('share_saved'));
  for (const language of ['-tr', '-sq', '-ro']) assert.deepEqual(names(language), names(''));
});
