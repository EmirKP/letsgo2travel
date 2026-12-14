export function journeyCentres(load) {
  return load('lib/travel-assistant/journey-centres.ts', {
    '../../mobile/src/lib/travelAreas': load('mobile/src/lib/travelAreas.ts'),
    '../../mobile/src/lib/searchText': load('mobile/src/lib/searchText.ts'),
    '../../mobile/src/data/budgetCityLabels': load('mobile/src/data/budgetCityLabels.ts'),
  });
}
