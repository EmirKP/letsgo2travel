import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {understandRequest:parse}=require('../mobile/src/lib/journeyRequests.ts');
const {rankedAlternatives,adaptPlace,dinnerSlot,discoveryGroup}=require('../mobile/src/lib/journeyAdapt.ts');
const {createMapJourney,addJourneyStop,journeyDayStops,validateMapJourney}=require('../mobile/src/lib/mapJourney.ts');
const center={latitude:48.85,longitude:2.3};
const place=(n,category,name='Venue '+n,extra={})=>({
  ...center,id:'node/'+n,name,category,sourceUrl:'https://www.openstreetmap.org/node/'+n,
  hours:null,description:null,accessible:null,website:null,free:null,representedCountry:null,fetchedAt:new Date().toISOString(),...extra
});
function sample(){
  let journey=createMapJourney({city:'Paris',center,dayCount:2,startDate:'2028-01-20'});
  journey=addJourneyStop(journey,place(1,'palace','Versailles'),1);
  journey=addJourneyStop(journey,place(2,'museum','Louvre Müzesi'),1);
  journey=addJourneyStop(journey,place(3,'park','Tuileries'),1,{priority:'high'});
  journey=addJourneyStop(journey,place(4,'monument','Tour Eiffel'),1,{fixedTime:'16:30'});
  journey=addJourneyStop(journey,place(5,'museum','Orsay'),2);
  return {journey,day:1,nextId:'node/2',completedIds:['node/1']};
}

test('local requests can ask for a late start, free admission or lunch in all four languages',()=>{
  const context=sample();
  for(const text of ['20 dakika geç kaldım','20 minutes late','20 minuta vonesë','20 de minute întârziere']){
    assert.deepEqual(parse(text,context).edit,{mode:'short',minutes:20},text);
  }
  for(const text of ['Ücretsiz alternatif bul','Free admission','Hyrje falas','Intrare gratuită','Para harcamak istemiyorum']){
    const edit=parse(text,context).edit;
    assert.equal(edit?.mode,'free',text);
    assert.equal(edit.freeOnly,true,text);
  }
  for(const text of ['Öğle yemeği istiyorum','Find lunch nearby','Dua drekë','Vreau prânzul','Yakında restoran bul']){
    assert.deepEqual(parse(text,context).edit,{mode:'break',minutes:45,preferred:'restaurant'},text);
  }
  for(const text of ['free wifi','gluten free restaurant','no free museums','ücretsiz kafe','free dinner']){
    assert.equal(parse(text,context).clarify,'unknown',text);
  }
  const swap=parse('Müze yerine ücretsiz park',context).edit;
  assert.equal(swap.target.place.id,'node/2');
  assert.equal(swap.preferred,'park');
  assert.equal(swap.freeOnly,true);
});

test('multilingual requests and close paraphrases use localized examples without transmitting user text',()=>{
  const context=sample();
  for (const [mode,phrases] of Object.entries({
    break:['Yoruldum, biraz oturmak istiyorum.','I need to rest','Dua të pushoj','Vreau să mă odihnesc','biraz dinlenmek istiyorm'],
    shopping:['Bugün alışveriş yapmak istiyorum.','Let’s go shopping','Dua të bëj pazar','vreau să fac cumpărături','Bugun alisveris yapmk istiyorm'],
    swap:['Bu müzeyi çıkar, yerine başka bir şey koy.','Replace this museum','Zëvendëso muzeun','Înlocuiește muzeul'],
    dinner:['Akşam romantik bir restoran bul.','A romantic dinner tonight','Dua një darkë romantike','Găsește un restaurant romantic'],
    rain:['Yağmur başladı','Keep me dry','Po bie shi','Plouă'],
    sunset:['Gün batımını izleyelim','Watch the sun go down','Shijo perëndimin','Vreau să văd apusul'],
    short:['Vaktim az','Short on time','Kam pak kohë','Am puțin timp'],
  })){
    for(const sentence of phrases)assert.equal(parse(sentence,context).edit?.mode,mode,sentence);
  }
});

test('uncertain, unsupported, contradictory and protected changes never silently choose another stop',()=>{
  const context=sample();
  for(const phrase of ['','Nasılsın?','Yarın alışveriş yapalım','Yemek istemiyorum','Bu müzeyi değiştirme','Mola ve alışveriş istiyorum','Günün üçüncü şehrine uçalım','Saat 25:99 restoran ayarla','Replace a place in New York','Müzeyi değiştir'.repeat(30),'No shopping','museum','yağmur yağmıyor']){
    assert.ok(parse(phrase,context).clarify,phrase);
  }
  for(const phrase of ['Versailles yerine kafe','Tuileries yerine mağaza','Tour Eiffel yerine park','4. durağı değiştir','Replace stop 3']){
    assert.equal(parse(phrase,context).clarify,'protected',phrase);
  }
  assert.equal(parse('Orsay yerine park',context).clarify,'target');
  assert.equal(parse('2. güne alışveriş ekle',context).clarify,'day');
  assert.equal(parse('Dinner on day 2',context).clarify,'day');
  const locked=sample();
  locked.journey.stops[1].priority='high';
  assert.equal(parse('Bu müzeyi değiştir',locked).clarify,'protected');
});

test('venue selection uses the specified stop rather than current stop, and honors replacement type',()=>{
  const context=sample();
  context.nextId='node/3';
  for(const sentence of ['Louvre yerine park ekle','Müzeyi çıkar, yerine park ekle','Replace the museum with a park','Înlocuiește muzeul cu un parc']){
    const {edit}=parse(sentence,context);
    assert.equal(edit?.target.place.id,'node/2',sentence);
    assert.equal(edit.preferred,'park');
    assert.equal(discoveryGroup(edit.mode,edit.target,edit),'nature');
    assert.equal(adaptPlace(context,'swap',place(9,'museum'),edit.target.place.id,undefined,edit),undefined);
    assert.ok(adaptPlace(context,'swap',place(9,'park'),edit.target.place.id,undefined,edit));
  }
  const {edit}=parse('Bu müzeyi çıkar, yerine başka bir şey koy.',context);
  const options=rankedAlternatives('swap',[place(6,'museum'),place(7,'statue')],center,context.journey,edit);
  assert.deepEqual(options.map(s=>s.place.id),['node/7']);
});

test('requests accept duration and time corrections, never applying the draft automatically',()=>{
  const context=sample(),original=structuredClone(context.journey);
  const dinner=parse('Akşam romantik bir restoran bul.',context).edit;
  assert.equal(dinner.romantic,true);
  const timed=parse('20.30 olsun',context,dinner).edit;
  assert.equal(timed.at,20*60+30);
  assert.equal(parse('7:30 pm',context,timed).edit.at,19*60+30);
  assert.equal(parse('8 pm',context,timed).edit.at,20*60);
  assert.equal(parse('Akşam 8 için restoran bul',context).edit.at,20*60);
  assert.equal(parse('Saati 20:15 olarak değiştir',context,timed).edit.at,20*60+15);
  assert.equal(parse('20.00’de yemeğe çıkalım',context).edit.at,20*60);
  assert.equal(parse('21:75',context,timed).clarify,'time');
  assert.equal(parse('another',context,timed,2).another,true);
  assert.equal(parse('başka',context,timed,2).another,true);
  assert.equal(parse('Tamam uygula',context,timed).clarify,'unknown');
  assert.equal(parse('45 dakika olsun',context,timed).edit.minutes,45);
  assert.equal(parse('Süreyi 1 saat kısalt',context).edit.minutes,60);
  assert.equal(parse('30 dk kazanalım',context).edit.minutes,30);
  assert.equal(parse('15 dakikalık mola',context).edit.minutes,15);
  assert.equal(parse('Pauză 20 de minute',context).edit.minutes,20);
  assert.deepEqual(context.journey,original);
});

test('shopping and short breaks precede the next stop, keeping existing visits, progress IDs and other days',()=>{
  const context=sample(),original=structuredClone(context.journey);
  for(const [phrase,category,minutes] of [['Bugün alışveriş yapmak istiyorum.','store',45],['10 dk mola','cafe',10]]){
    const {edit}=parse(phrase,context);
    const out=adaptPlace(context,edit.mode,place(7,category),undefined,undefined,edit);
    assert.ok(out && validateMapJourney(out.preview));
    assert.deepEqual(journeyDayStops(out.preview,1).map(s=>s.place.id),['node/1','node/7','node/2','node/3','node/4']);
    assert.equal(out.duration,minutes);
    assert.deepEqual(journeyDayStops(out.preview,2),journeyDayStops(original,2));
    assert.deepEqual(context.journey,original);
  }
  assert.equal(adaptPlace(context,'shopping',place(11,'museum')),undefined);
  assert.equal(adaptPlace(context,'shopping',place(12,'store'),undefined,undefined,{mode:'shopping',minutes:240}),undefined);
});

test('dinner fits the end of the day, avoids closed places and prioritizes matching restaurant descriptions',()=>{
  const context=sample(),now=Date.parse('2028-01-20T18:00:00Z');
  const {edit}=parse('Akşam romantik bir restoran bul.',context);
  const candidates=rankedAlternatives('dinner',[
    place(6,'cafe'),place(7,'restaurant'),place(8,'restaurant','Bistro',{latitude:48.852,description:'Candlelit rooftop terrace'}),
  ],center,context.journey,edit);
  assert.deepEqual(candidates.map(x=>x.place.id),['node/8','node/7']);
  const start=dinnerSlot(context,'Europe/Paris',undefined,now);
  assert.equal(start,19*60+15);
  assert.equal(dinnerSlot(context,'Europe/Paris',18*60,now),undefined);
  assert.equal(dinnerSlot(context,'Europe/Paris',undefined,now+86400000),undefined);
  assert.equal(adaptPlace(context,'dinner',place(9,'restaurant','Closed',{hours:'09:00-16:30'}),undefined,start,edit),undefined);
  const out=adaptPlace(context,'dinner',candidates[0].place,undefined,start,edit);
  assert.equal(out.fixedTime,'19:15');
  assert.equal(out.duration,60);
  assert.equal(journeyDayStops(out.preview,1).at(-1).place.id,'node/8');
  assert.ok(validateMapJourney(out.preview));
});
