import { BUDGET_CITY_LABELS, type BudgetCityLabels } from '../../mobile/src/data/budgetCityLabels';
import { TRAVEL_CENTRES } from '../../mobile/src/lib/travelAreas';
import { normalizeSearchText } from '../../mobile/src/lib/searchText';

// The UI catalogue imports WebP photographs and cannot be loaded in the API.
// Keep this small, public allowlist in parity with every city card and locale
// (tests/city-destinations.mjs). No arbitrary client coordinate is trusted.
function centre(labels: string | BudgetCityLabels, latitude: number, longitude: number) {
  return { names: typeof labels === 'string' ? BUDGET_CITY_LABELS[labels] : labels, latitude, longitude };
}
const cities = [
  centre('FR-paris', 48.8566, 2.3522),
  centre({ tr: 'Bali', en: 'Bali', sq: 'Bali', ro: 'Bali' }, -8.4095, 115.1889),
  centre({ tr: 'Tokyo', en: 'Tokyo', sq: 'Tokio', ro: 'Tokyo' }, 35.6762, 139.6503),
  centre('IT-rome', 41.9028, 12.4964),
  centre('BA-sarajevo', 43.8563, 18.4131),
  centre('RO-bucharest', 44.4268, 26.1025),
  centre('AL-tirana', 41.3275, 19.8187),
  centre('RS-belgrade', 44.7866, 20.4489),
  centre('LV-riga', 56.9496, 24.1052),
  centre('LT-vilnius', 54.6872, 25.2797),
  centre('FR-strasbourg', 48.5734, 7.7521),
  centre('ME-podgorica', 42.4304, 19.2594),
  centre('EE-tallinn', 59.437, 24.7536),
  centre('PL-warsaw', 52.2297, 21.0122),
  centre('PL-krakow', 50.0647, 19.945),
  centre('SK-bratislava', 48.1486, 17.1077),
  centre('PL-gdansk', 54.352, 18.6466),
  centre('PT-lisbon', 38.7223, -9.1393),
  centre('HU-budapest', 47.4979, 19.0402),
  centre('HR-zagreb', 45.815, 15.9819),
  centre('GR-athens', 37.9838, 23.7275),
  centre('PT-porto', 41.1579, -8.6291),
  centre('GB-cardiff', 51.4816, -3.1791),
  centre('FR-lyon', 45.764, 4.8357),
  centre('CZ-prague', 50.0755, 14.4378),
  centre('DE-berlin', 52.52, 13.405),
  centre('BE-brussels', 50.8503, 4.3517),
  centre('AT-salzburg', 47.8095, 13.055),
  centre('LU-luxembourg', 49.6116, 6.1319),
  centre('HR-dubrovnik', 42.6507, 18.0944),
  centre('SE-stockholm', 59.3293, 18.0686),
  centre('SI-ljubljana', 46.0569, 14.5058),
  centre('FR-nice', 43.7102, 7.262),
  centre('GB-belfast', 54.5973, -5.9301),
  centre('GB-london', 51.5074, -0.1278),
  centre('DE-hamburg', 53.5511, 9.9937),
  centre('IT-florence', 43.7696, 11.2558),
  centre('AT-vienna', 48.2082, 16.3738),
  centre('BE-bruges', 51.2093, 3.2247),
  centre('FI-helsinki', 60.1699, 24.9384),
  centre('ES-madrid', 40.4168, -3.7038),
  centre('IT-venice', 45.4408, 12.3155),
  centre('IE-cork', 51.8985, -8.4756),
  centre('NL-amsterdam', 52.3676, 4.9041),
  centre('IE-dublin', 53.3498, -6.2603),
  centre('ES-barcelona', 41.3851, 2.1734),
  centre('CH-geneva', 46.2044, 6.1432),
  centre('GB-edinburgh', 55.9533, -3.1883),
  centre('DK-copenhagen', 55.6761, 12.5683),
  centre('NO-oslo', 59.9139, 10.7522),
];

export function isJourneyCentre(area: { name: string; latitude: number; longitude: number; sourceUrl?: string | null }) {
  if (area.sourceUrl) return false;
  const matches = (city: { latitude: number; longitude: number }) =>
    city.latitude === area.latitude && city.longitude === area.longitude;
  return TRAVEL_CENTRES.some(city => matches(city) && city.name === area.name)
    || cities.some(city => matches(city) && Object.values(city.names).includes(area.name));
}

export function findJourneyCentre(query: string, locale: keyof BudgetCityLabels) {
  const text = normalizeSearchText(query);
  const city = cities.find(row => Object.values(row.names).some(name => normalizeSearchText(name) === text));
  return city ? { name: city.names[locale], latitude: city.latitude, longitude: city.longitude } : null;
}
