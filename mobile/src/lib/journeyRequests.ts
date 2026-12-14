import { normalizeSearchText } from './searchText';
import { journeyDayStops, timeMinutes, type JourneyStop } from './mapJourney';
import { remainingDay, type ChangeKind, type DayContext } from './journeyAdapt';

export type RequestMode = ChangeKind | 'short';
export type EditIntent = {
  mode: RequestMode;
  minutes?: number;
  at?: number;
  romantic?: boolean;
  freeOnly?: boolean;
  target?: JourneyStop;
  preferred?: 'park' | 'cafe' | 'museum' | 'shopping' | 'restaurant';
  avoid?: string;
};
type Clarify = 'unknown' | 'target' | 'protected' | 'time' | 'day' | 'multiple';
export type RequestResult = { edit: EditIntent } | { clarify: Clarify } | { another: true };

// Compact nearest-example classifier. Character trigrams tolerate incomplete words,
// misspellings and phone keyboards without accents. Prompts stay in this sheet.
const examples: Record<RequestMode,string[]> = {
  free: [
    'ücretsiz bir yer bul','para harcamadan gezelim','bütçem azaldı','bedava bir yer öner',
    'free admission','something free nearby','my budget is running low',
    'një vend falas','hyrje falas','mai am puțini bani','intrare gratuită',
  ],
  break: [
    'yoruldum biraz oturmak istiyorum','dinlenelim','biraz dinlenmek istiyorum','mola verelim','kahve içelim','yakında kafe bul',
    'I am tired','can we sit down','somewhere to sit','take a break','coffee stop','need to rest',
    'jam lodhur','dua të pushoj','të ulemi pak','pauzë për kafe',
    'am obosit','pauză de cafea','vreau să mă odihnesc','hai să stăm jos',
  ],
  shopping: [
    'bugün alışveriş yapmak istiyorum','mağaza gezelim','çarşıya gidelim','hediyelik eşya alalım',
    'I want to go shopping','buy souvenirs','buy a gift','browse stores','find a boutique',
    'dua të bëj pazar','të bëjmë blerje','gjej një dyqan','dua suvenire',
    'vreau să fac cumpărături','caut magazine','găsește suveniruri',
  ],
  dinner: [
    'akşam romantik bir restoran bul','akşam yemeği','akşama bir yer öner','yemek yiyelim','bir lokanta öner',
    'dinner tonight','find a romantic restaurant','date night','find a restaurant for dinner',
    'dua një darkë romantike','gjej një restorant','ku të hamë sonte',
    'vreau o cină romantică','caută un restaurant','unde mâncăm diseară',
  ],
  swap: [
    'bu müzeyi çıkar yerine başka bir şey koy','bu durağı değiştir','yerine başka yer öner','değiştirelim',
    'swap this stop','replace this museum','change the next stop','instead of this place',
    'zëvendëso muzeun','ndrysho këtë ndalesë','diçka tjetër në vend të',
    'înlocuiește muzeul','schimbă oprirea','altceva în locul acesta',
  ],
  short: [
    'geç kaldım','geciktik','programın gerisindeyiz','running late','behind schedule',
    'jemi me vonesë','am întârziat',
    'vaktim az','zamanım kalmadı','rotayı kısalt','zaman kazanmak istiyorum','acelem var','daha hızlı gezelim',
    'short on time','shorten the itinerary','save time','in a hurry',
    'kam pak kohë','shkurto vizitat','jam me nxitim',
    'am puțin timp','scurtează vizitele','mă grăbesc',
  ],
  rain: [
    'yağmur başladı','ıslanmak istemiyorum','kapalı bir yer bul','hava yağmurlu',
    'it is raining','stay indoors','keep me dry','find indoor stops',
    'po bie shi','një vend i mbyllur','duhet të strehohemi',
    'plouă','vreau la interior','un loc acoperit',
  ],
  sunset: [
    'gün batımını izleyelim','güneşin batışını görmek istiyorum','günbatımı','manzara bul',
    'catch the sunset','watch the sun go down','a scenic viewpoint',
    'shiko perëndimin e diellit','gjej një pamje',
    'vreau să văd apusul','prinde apusul','un punct panoramic',
  ],
};

function clean(value: string) {
  return normalizeSearchText(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function features(text: string) {
  const grams = new Set<string>();
  for (const word of clean(text).split(' ')) {
    if (word.length < 3) continue;
    const padded = ' ' + word + ' ';
    for (let i=0; i+2<padded.length; i++) grams.add(padded.slice(i,i+3));
  }
  return grams;
}
const training = (Object.keys(examples) as RequestMode[]).flatMap(mode =>
  examples[mode].map(phrase => ({mode,grams: features(phrase)})));
function infer(text: string) {
  const query = features(text);
  if (query.size < 4) return;
  const scores = new Map<RequestMode,number>();
  for (const {mode,grams} of training) {
    let shared = 0;
    for (const gram of grams) if (query.has(gram)) shared++;
    const similarity = shared / Math.sqrt(grams.size * query.size);
    if (shared>=4 && similarity>(scores.get(mode) ?? 0)) scores.set(mode,similarity);
  }
  const [first, second] = [...scores].sort((a,b)=>b[1]-a[1]);
  if (first && first[1]>=.48 && first[1]-(second?.[1] ?? 0)>.11) return first[0];
}

const swap = /\b(degistir\w*|cikar\w*|yerine|swap|replace|switch|instead|change|ndrysho\w*|zevendeso\w*|ne vend|inlocui\w*|schimba\w*|in locul)\b/;
const park = /\b(park\w*|bahce\w*|garden\w*|kopsht\w*|parc\w*|gradin\w*)\b/;
const museum = /\b(muze\w*|museum\w*)\b/;
const shopping = /\b(alis ?veris\w*|magaza\w*|hediyelik\w*|butik\w*|shopping|shops?|stores?|souvenirs?|dyqan\w*|blerje\w*|suvenir\w*|cumparatur\w*|magazin\w*)\b/;
const cafe = /\b(kafe\w*|kahve\w*|coffee|cafe\w*)\b/;
const restaurant = /\b(restoran\w*|restaurant\w*|lokanta\w*)\b/;
const dinner = /\b(yeme[kg]\w*|dinner|date night|darke\w*|cina|romanti\w*)\b/;
const free = /\b(ucretsiz\w*|bedava\w*|parasiz|para harcamadan|butcem az\w*|butcem bitti|free(?: entry| admission| places?)?|no charge|without spending|falas|pa pagese|gratuit\w*|fara plata)\b/;
const lunch = /\b(og[lu]e\w*|acikt\w*|lunch|hungry|dreke\w*|pranz\w*|foame)\b/;
const nearby = /\b(yakin\w*|simdi|nearby|near me|right now|afer|tani|aproape|acum)\b/;
function preference(text: string): EditIntent['preferred'] {
  if (museum.test(text)) return 'museum';
  if (park.test(text)) return 'park';
  if (shopping.test(text)) return 'shopping';
  if (restaurant.test(text)) return 'restaurant';
  if (cafe.test(text)) return 'cafe';
}
function modeFor(text: string): RequestMode | undefined {
  if (swap.test(text)) return 'swap';
  if (free.test(text)||text==='para harcamak istemiyorum') return 'free';
  if (/\b(gun ?batim\w*|gunes\w* batis\w*|sunset|perendim\w*|apus\w*)\b/.test(text)) return 'sunset';
  if (/\b(yagmur\w*|kapali yer\w*|rain\w*|indoor\w*|bie shi|ploua)\b/.test(text)) return 'rain';
  if (/\b(kisalt\w*|acele\w*|vaktim az|gec kald\w*|gecik\w*|geridey\w*|(?:zaman|dk|dakika|saat) kazan\w*|shorten|save (?:time|\d+)|hurry|running late|behind schedule|minutes? late|shkurto\w*|vones\w*|intarzi\w*|scurteaz\w*)\b/.test(text)) return 'short';
  if (shopping.test(text)) return 'shopping';
  if (lunch.test(text) || (nearby.test(text) && restaurant.test(text) && !/\b(aksam\w*|dinner|romanti\w*|darke\w*|cina)\b/.test(text))) return 'break';
  if (/\b(yorul\w*|mola\w*|otur\w*|dinlen\w*|tired|rest|break|lodhur|pushim\w*|pauz\w*|obosit\w*)\b/.test(text) || cafe.test(text)) return 'break';
  if (restaurant.test(text) || dinner.test(text)) return 'dinner';
  const inferred = infer(text);
  // A lone place type is not a request to replace anything on the itinerary.
  return inferred==='swap' && text.split(' ').length<2 ? undefined : inferred;
}

function findTarget(context: DayContext, text: string, namedPlace: JourneyStop | undefined, kind?: EditIntent['preferred']) {
  const {stops, flexible, next} = remainingDay(context);
  const number = text.match(/\b(\d+)\s+(?:durag\w*|durak\w*|stop|oprire|ndalese)\b|\b(?:stop|oprirea|ndalesa)\s+(\d+)\b/);
  const exact = namedPlace ?? (number ? stops[Number(number[1] ?? number[2]) - 1] : undefined);
  if (number || exact) return exact;
  if (kind) {
    const matches = stops.filter(s=>s.place.category === kind ||
      kind === 'shopping' && s.place.group==='shopping' || kind === 'park' && s.place.category==='garden');
    return matches.find(s=>s.id===next?.id) ?? matches.find(s=>flexible.includes(s)) ?? matches[0];
  }
  if (/\b(bu|siradaki|durak\w*|durag\w*|this|next|stop|kete|ndales\w*|oprire\w*|acest\w*)\b/.test(text) || text==='') return next;
}
function namedStop(context: DayContext, text: string) {
  const words = new Set(text.split(' '));
  const named = journeyDayStops(context.journey,context.day).map(stop=>{
    const name = clean(stop.place.name);
    if ((' '+text+' ').includes(' '+name+' ')) return {stop,weight:1000+name.length};
    const weight = name.split(' ').reduce((sum,w)=>w.length>=4 && !preference(w) && words.has(w) ? sum+w.length : sum,0);
    return {stop,weight};
  }).sort((a,b)=>b.weight-a.weight);
  if (named[0]?.weight && named[0].weight!==named[1]?.weight) return named[0].stop;
}

// Only structured, locally resolved requests can reach discovery. Neither this
// classifier nor a previous suggestion can confirm or persist a change.
export function understandRequest(raw: string, context: DayContext, prior?: EditIntent, alternatives=0): RequestResult {
  if (!raw.trim() || raw.length>240) return {clarify:'unknown'};
  const text = clean(raw);
  if (/\b(free time|free wifi|gluten free|sugar free|tax free)\b/.test(text)
    || free.test(text)&&(lunch.test(text)||dinner.test(text))) return {clarify:'unknown'};
  const dayNumber = text.match(/\b(\d+)\s+(?:gun\w*|dite\w*)\b|\b(?:day|dita|ziua)\s+(\d+)\b/);
  if (/\b(yarin\w*|tomorrow|neser|maine|yesterday|dun|haftaya)\b/.test(text) ||
      dayNumber && Number(dayNumber[1] ?? dayNumber[2])!==context.day) return {clarify:'day'};
  if (/\b(istemiyor\w*|istemem|yapma|degistirme|ekleme|silme|yagmiyor|olmasin|dont|don t|do not|no|not|never|mos|nuk dua|nu vreau|nu schimba)\b/.test(text)
      && !text.includes('islanmak istemiyorum') && !/^(?:no charge|para harcamak istemiyorum)$/.test(text)) return {clarify:'unknown'};
  if (alternatives>1 && /^(baska( bir)?( oneri| yer| tane| secenek| sey)?|digeri|siradaki|another( one)?|next( option)?|tjeter|nje tjeter|altceva|alta|inca una)$/.test(text)) return {another:true};
  const clock = normalizeSearchText(raw).match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/);
  const hourOnly = !clock && (text.match(/\b(\d{1,2})\s*(am|pm)\b/) ??
    text.match(/\b(?:aksam|saat|at|ora|ne)\s+(\d{1,2})(?!\s*(?:dk|dakika|min))\b/));
  const duration = text.match(/\b(\d{1,3})\s*(?:de )?(dk\w*|dakika\w*|min\w*|saat\w*|hours?|ore|ora)\b/);
  const minutes = duration ? +duration[1] * (/^(saat|hour|ore|ora)/.test(duration[2])?60:1)
    : /\b(yarim saat|half an hour|gjysme ore|jumatate de ora)\b/.test(text) ? 30 : undefined;
  if (minutes!==undefined && (minutes<5 || minutes>240)) return {clarify:'time'};
  const mode = prior?.mode==='dinner' && (clock || hourOnly) && /\b(saati|time|ora)\b/.test(text) ? undefined : modeFor(text);
  if (mode!=='swap') {
    const clauses = text.split(/\b(?:ve|sonra|and|then|dhe|pastaj|si|apoi)\b/);
    if (clauses.length>1 && new Set(clauses.map(modeFor).filter(Boolean)).size>1) return {clarify:'multiple'};
  }
  if (!mode && !prior) return {clarify:'unknown'};
  const edit: EditIntent | undefined = mode ? {mode} : (clock || hourOnly || minutes) && prior ? {...prior} : undefined;
  if (!edit) return {clarify:'unknown'};
  if (clock || hourOnly) {
    const hour = Number(clock ? clock[1] : hourOnly && hourOnly[1]);
    const suffix = clock ? clock[3] : hourOnly && hourOnly[2];
    const h = suffix ? hour%12+(suffix==='pm'?12:0) : hour>=5 && hour<=11 && text.includes('aksam') ? hour+12 : hour;
    const at = timeMinutes(String(h).padStart(2,'0')+':'+(clock?.[2] ?? '00'));
    if (at===null || edit.mode!=='dinner' || (suffix && (hour<1 || hour>12)) || at<17*60 || at>23*60) return {clarify:'time'};
    edit.at = at;
  }
  if (minutes) {
    if (edit.mode==='rain' || edit.mode==='sunset') return {clarify:'time'};
    edit.minutes = minutes;
  }
  if (edit.mode==='dinner') edit.romantic = /\bromanti\w*/.test(text) || edit.romantic;
  if (edit.mode==='break' && cafe.test(text)) edit.preferred = 'cafe';
  if (edit.mode==='break' && !cafe.test(text) && (restaurant.test(text)||lunch.test(text))) {
    edit.preferred='restaurant';edit.minutes??=45;
  }
  if (edit.mode==='free') {
    const venue=preference(text);
    if (venue && venue!=='museum' && venue!=='park') return {clarify:'unknown'};
    edit.preferred=venue??edit.preferred;
    edit.freeOnly=true;
  }
  if (edit.mode==='swap') {
    const named = namedStop(context,text);
    const separator = text.match(/\b(yerine|with|me|cu|instead of|ne vend te|in locul)\b/);
    const before = separator ? text.slice(0,separator.index) : text;
    const after = separator ? text.slice(separator.index!+separator[0].length) : '';
    const reverse = !!separator && /^(instead of|ne vend te|in locul)$/.test(separator[0]);
    const kind = preference(reverse ? after : before);
    const target = edit.target ?? findTarget(context,text,named,kind);
    if (!target) return {clarify:'target'};
    if (!remainingDay(context).flexible.some(stop=>stop.id===target.id)) return {clarify:'protected'};
    edit.target = target;
    edit.preferred = preference(reverse?before:after) ?? edit.preferred;
    if (free.test(text)) edit.freeOnly=true;
    if (!edit.preferred && /\b(baska|farkli|different|tjeter|altceva)\b/.test(text)) edit.avoid = target.place.category;
  }
  return {edit};
}
