import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {readSharedPlace,placeSearchText,mapPlaceForReview,placeLabels,placeChoices} = require('../mobile/src/lib/socialPlaceImport.ts');
const {appendSocialPlace} = require('../mobile/src/lib/socialRoute.ts');
const instagram = 'https://www.instagram.com/reel/Fake9X-1/?igsh=mock-private';
const tiktok = 'https://www.tiktok.com/@user.name/video/1234567890?_t=mock-private';

test('The accepted caption hint and the map title remain selectable, without repeating the same name or revealing extra text', () => {
  assert.deepEqual(placeChoices('Demo Museum','Another Museum'),['Another Museum','Demo Museum']);
  assert.deepEqual(placeChoices('Demo Museum','Demo museum'),[]);
  assert.deepEqual(placeChoices('📍 Topkapı Sarayı','TOPKAPI SARAYI'),[]);
  assert.deepEqual(placeChoices('📍 Topkapı Sarayı','@private'),['Topkapı Sarayı']);
  assert.deepEqual(placeChoices('Demo Museum @private','Another Museum'),[]);
  assert.deepEqual(placeChoices('https://example.invalid?q=Demo+Museum','Another Museum'),[]);
  assert.deepEqual(placeChoices('📍 Demo Museum\n📍 Another Museum',''),['Demo Museum','Another Museum']);
});

test('Name-only social additions cannot silently update a generated map summary without a stop', () => {
  const {createMapJourney,mapJourneyToSavedRoute} = require('../mobile/src/lib/mapJourney.ts');
  const saved = mapJourneyToSavedRoute(createMapJourney({city:'Demo',center:{latitude:40,longitude:29},dayCount:2}));
  const original = structuredClone(saved);
  assert.throws(()=>appendSocialPlace(saved,0,1,'Demo Museum'));
  assert.deepEqual(saved,original);
});

test('A social label remains one stop. Turkish casing, whitespace and composed characters do not duplicate a day entry', () => {
  const saved = {plan:{routes:[{dailyPlan:['Intro\n• Topkapı Sarayı\n• İstanbul\n• Musée']}] } };
  for (const name of ['TOPKAPI   SARAYI','istanbul','Muse\u0301e'])
    assert.equal(appendSocialPlace(saved,0,0,name),saved);
  for (const name of ['Museum\n• Another place','Museum\rOther','Museum\u2028Other'])
    assert.throws(()=>appendSocialPlace(saved,0,0,name));
  assert.equal(appendSocialPlace(saved,0,0,'Museum').plan.routes[0].dailyPlan[0],saved.plan.routes[0].dailyPlan[0]+'\n• Museum');
});

test('Only supported HTTPS post and short links are accepted. Bare URLs never guess from handles, IDs or tracking parameters', () => {
  for (const link of [instagram,'https://instagram.com/p/mock/', 'https://instagram.com/name/reel/abc']) {
    assert.deepEqual(readSharedPlace(link), {platform:'Instagram',suggestion:''});
  }
  for (const link of [tiktok,'https://vm.tiktok.com/Abcd/', 'https://vt.tiktok.com/aZ/', 'https://tiktok.com/t/abc/']) {
    assert.deepEqual(readSharedPlace(link), {platform:'TikTok',suggestion:''});
  }
  for (const invalid of ['','https://instagram.com/', 'https://www.tiktok.com/@name', 'https://instagram.com.evil.invalid/reel/x',
    'https://instagram.com@unsafe.invalid/p/fake','https://a@instagram.com/p/test','https://l.instagram.com/?u=fake',
    'https://instagram.com:12345/reel/foo', 'https://www.tiktok.com:443/@name/video/123', 'http://vm.tiktok.com/abc',
    'https://instagram.com/p/a%2Fb', 'https://instagram.com/messages/direct/123', instagram+' '+tiktok,
    'file:///example', 'javascript:alert(1)', 'a'.repeat(4097)+instagram]) assert.equal(readSharedPlace(invalid),null,invalid);
});

test('Place hints stay local, work in four languages and exclude social URLs, handles and hashtags', () => {
  for (const [label,place] of [['📍','Galata Kulesi, İstanbul'],['Konum:','Topkapı Sarayı'],['Address:','Louvre Museum'],
    ['Locație:','Piața Unirii'],['Vendndodhja:','Sheshi Skënderbej']]) {
    const result=readSharedPlace('Post\n'+label+' '+place+' @author #travel\n'+tiktok);
    assert.deepEqual(result,{platform:'TikTok',suggestion:place});
  }
  assert.equal(readSharedPlace('https://instagram.com/explore/locations/123/trevi-fountain/?q=secret').suggestion,'trevi fountain');
  assert.equal(readSharedPlace('Galata Kulesi, İstanbul '+instagram).suggestion,'Galata Kulesi, İstanbul');
  assert.equal(readSharedPlace('My last visit to Le Louvre '+instagram,[{name:'Le Louvre'}]).suggestion,'Le Louvre');
  for (const prose of ['Watch this!', '📍One\n📍Two','📍email@example.invalid', 'DM @me', '📍1234567890']) {
    assert.equal(readSharedPlace(prose+' '+instagram).suggestion,'');
  }
});

test('A post with multiple venue labels lets the traveller choose locally and never picks the first one by default', () => {
  const text = '📍 Galata Kulesi @demo\n📍 Topkapı Sarayı #istanbul\nKonum: TOPKAPI SARAYI\n📍 @handle\n📍 +90 555 555 55 55\n'+instagram;
  assert.equal(readSharedPlace(text).suggestion,'');
  assert.deepEqual(placeLabels(text),['Galata Kulesi','Topkapı Sarayı']);
  assert.deepEqual(placeLabels('Place: Louvre Museum; Location: Eiffel Tower'),['Louvre Museum','Eiffel Tower']);
  assert.deepEqual(placeLabels('📍 Cafe One, 📍 Cafe Two'),['Cafe One','Cafe Two']);
  assert.deepEqual(placeLabels('Locație: Piața Unirii\nVendi: Sheshi Skënderbej'),['Piața Unirii','Sheshi Skënderbej']);
  assert.deepEqual(placeLabels('📍 A private URL https://example.org?name=secret\n📍 mail@example.org\n📍 12345'),[]);
  assert.deepEqual(placeLabels('📍 Paris '+instagram),['Paris']);
});

test('Shared map links only yield a plain reviewed hint from an exact supported host and path', () => {
  for (const [url,platform,suggestion] of [
    ['https://maps.apple.com/place?name=Galata%20Kulesi&coordinate=41,28&private=secret','Apple Maps','Galata Kulesi'],
    ['https://maps.apple.com/?q=Trevi+Fountain&ll=10,20','Apple Maps','Trevi Fountain'],
    ['https://maps.apple.com/?q=Galeria+(Istanbul)','Apple Maps','Galeria (Istanbul)'],
    ['(https://maps.apple.com/?q=Galeria+(Istanbul)).','Apple Maps','Galeria (Istanbul)'],
    ['https://www.google.com/maps/place/Mus%C3%A9e+du+Louvre/@41,28,14z','Google Maps','Musée du Louvre'],
    ['https://www.google.com/maps/search/?api=1&query=Topkap%C4%B1+Saray%C4%B1','Google Maps','Topkapı Sarayı'],
    ['https://maps.app.goo.gl/secret','Google Maps',''],
    ['https://maps.apple.com/?q=41.0587,28.0302','Apple Maps',''],
    ['https://www.google.com/maps/place/abc%40example.com','Google Maps',''],
    ['https://maps.apple.com/place?name=One&name=Two','Apple Maps',''],
  ]) assert.deepEqual(readSharedPlace(url),{platform,suggestion});
  for (const url of ['https://maps.apple.com.invalid/?q=foo','https://www.google.com/maps/dir/foo/bar','https://google.com/login?query=foo','https://evil.test/maps/place/example','https://maps.apple.com@evil.test/place?name=abc']) assert.equal(readSharedPlace(url),null);
});

test('Reviewed search rejects URLs, accounts, phone numbers, hidden characters and identifiers', () => {
  for (const text of ['','A', 'https://username.invalid','@myself', 'Test @instagram', 'Name﹫domain', 'user.mail.test',
    'example.com', 'www shop', '+90 123 456 789', '5 3 2 7 6 5', 'eMail test', 'Cafe/abc', 'foo\u200bbar',
    'İstanbul #travel', '1'.repeat(100), 'x'.repeat(81), '\u202eplace', 'A <script>']) assert.equal(placeSearchText(text),'',text);
  assert.equal(placeSearchText("  Musée   d’Orsay, Paris  "), "Musée d’Orsay, Paris");
});

test('Only real place results reach review. No caption, redirect, or social handle is copied to a route', () => {
  const actual={kind:'place',id:'node/123',category:'museum',name:'Louvre',latitude:48.86,longitude:2.34,
    sourceUrl:'https://www.openstreetmap.org/node/123',address:'Paris',caption:instagram};
  assert.equal(mapPlaceForReview({...actual,kind:'area'},'test'),null);
  const place=mapPlaceForReview(actual,'2026-12-02T10:00:00.000Z');
  assert.equal(place.id,actual.id);
  assert.equal(place.sourceUrl,actual.sourceUrl);
  assert.equal(place.category,'museum');
  assert.equal(place.description,null);
  assert.doesNotMatch(JSON.stringify(place), /instagram|private|caption/);
});
