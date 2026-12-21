import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {readSharedPlace,placeSearchText,mapPlaceForReview} = require('../mobile/src/lib/socialPlaceImport.ts');
const instagram = 'https://www.instagram.com/reel/Fake9X-1/?igsh=mock-private';
const tiktok = 'https://www.tiktok.com/@user.name/video/1234567890?_t=mock-private';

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
