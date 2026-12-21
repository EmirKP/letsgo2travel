import { COUNTRY_LIST } from '../data/countries';
import { continent } from './explorerCollection';
import { milestonesKey } from './guestPassportKeys';

export const heritageSites = [
  ['topkapi', 'TUR', 'Topkapı Sarayı', 'Topkapı Palace', 'Pallati Topkapı', 'Palatul Topkapı'],
  ['blue-mosque', 'TUR', 'Sultanahmet Camii', 'Blue Mosque', 'Xhamia Blu', 'Moscheea Albastră'],
  ['ephesus', 'TUR', 'Efes Antik Kenti', 'Ancient Ephesus', 'Efesi i lashtë', 'Efesul antic'],
  ['acropolis', 'GRC', 'Atina Akropolü', 'Acropolis of Athens', 'Akropoli i Athinës', 'Acropola din Atena'],
  ['tower', 'GBR', 'Londra Kalesi', 'Tower of London', 'Kulla e Londrës', 'Turnul Londrei'],
  ['alhambra', 'ESP', 'Elhamra Sarayı', 'Alhambra', 'Alhambra', 'Alhambra'],
  ['eiffel', 'FRA', 'Eyfel Kulesi', 'Eiffel Tower', 'Kulla Eifel', 'Turnul Eiffel'],
  ['giza', 'EGY', 'Gize Piramitleri', 'Pyramids of Giza', 'Piramidat e Gizës', 'Piramidele din Giza'],
  ['angkor', 'KHM', 'Angkor Vat', 'Angkor Wat', 'Angkor Wat', 'Angkor Wat'],
  ['himeji', 'JPN', 'Himeji Kalesi', 'Himeji Castle', 'Kështjella Himeji', 'Castelul Himeji'],
  ['liberty', 'USA', 'Özgürlük Heykeli', 'Statue of Liberty', 'Statuja e Lirisë', 'Statuia Libertății'],
  ['moai', 'CHL', 'Paskalya Adası Moaileri', 'Moai of Easter Island', 'Moai i Ishullit të Pashkëve', 'Moai din Insula Paștelui'],
] as const;

export const continentNames = {
  europe: ['Avrupa', 'Europe', 'Evropë', 'Europa'],
  asia: ['Asya', 'Asia', 'Azi', 'Asia'],
  africa: ['Afrika', 'Africa', 'Afrikë', 'Africa'],
  'north-america': ['Kuzey Amerika', 'North America', 'Amerika e Veriut', 'America de Nord'],
  'south-america': ['Güney Amerika', 'South America', 'Amerika e Jugut', 'America de Sud'],
  oceania: ['Okyanusya', 'Oceania', 'Oqeani', 'Oceania'],
  antarctica: ['Antarktika', 'Antarctica', 'Antarktidë', 'Antarctica'],
};

const regions = new Map<keyof typeof continentNames, string[]>();
for (const {alpha3} of COUNTRY_LIST) {
  const key = continent(alpha3);
  if (!key) continue;
  if (!regions.has(key)) regions.set(key, []);
  regions.get(key)!.push(alpha3);
}

export function continentProgress(countries: readonly string[]) {
  const visited = new Set(countries);
  return [...regions].map(([key, codes]) => ({
    key, total: codes.length, count: codes.filter(code => visited.has(code)).length,
  })).sort((a,b) => b.count - a.count);
}

type Settings = { goal: number | null; sites: string[] };
type Change = { goal: number | null } | { site: string; selected: boolean };

function validate(value: Settings): Settings {
  if (!value || (value.goal !== null && (!Number.isInteger(value.goal) || value.goal < 1 || value.goal > COUNTRY_LIST.length))
    || !Array.isArray(value.sites) || !value.sites.every(key => heritageSites.some(site => site[0] === key))) {
    throw Error('Invalid explorer milestones');
  }
  return { goal: value.goal, sites: [...new Set(value.sites)] };
}

export function readMilestones(owner?: string | null): Settings {
  const json = localStorage.getItem(milestonesKey(owner));
  return json === null ? { goal: null, sites: [] } : validate(JSON.parse(json));
}

// Private, non-scoring milestones never update the visited list or proofs.
export function updateMilestones(owner: string | null | undefined, change: Change) {
  const current = readMilestones(owner);
  const next = 'goal' in change
    ? validate({ ...current, goal: change.goal })
    : validate({ ...current, sites: change.selected
        ? [...current.sites, change.site]
        : current.sites.filter(id => id !== change.site) });
  const key = milestonesKey(owner);
  if (!next.goal && !next.sites.length) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(next));
  return next;
}
