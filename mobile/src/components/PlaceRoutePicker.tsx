import type { JourneyPlace } from '../lib/mapJourney';
import { usePlaceLabels, usePlaceRoute } from './usePlaceRoute';
import { Sheet } from './Sheet';
import './travel-share.css';

type Owner = string | null;

export default function SavedPlaceRouteSheet({ ownerId, place, onClose, onSaved }: {
  ownerId: Owner;
  place: JourneyPlace;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t } = usePlaceLabels();
  const route = usePlaceRoute(ownerId);
  return <Sheet open title={t('Rotaya ekle', 'Add to route', 'Shto në itinerar', 'Adaugă la traseu')} onClose={onClose} className="share-places">
    <div className="share-form">
      <strong>{place.name}</strong>
      <p>{place.address || [place.latitude.toFixed(5), place.longitude.toFixed(5)].join(', ')}</p>
      {route.choice || <p>{t('Önce Planlar’dan bir harita rotası kaydet. Mekân burada kalacak.', 'Save a map route in Plans first. This place will stay here.', 'Ruaj fillimisht një itinerar te Planet. Vendi mbetet këtu.', 'Salvează mai întâi un traseu în Planuri. Locul rămâne aici.')}</p>}
      {route.assignment(place, () => onSaved([place.name, route.journey?.title, route.dayName(route.day), t('Eklendi', 'Added', 'U shtua', 'Adăugat')].join(' · ')))}
    </div>
  </Sheet>;
}
