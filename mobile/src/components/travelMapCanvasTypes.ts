import type { Coordinates, Place } from '../../../lib/travel-assistant/types';
import type { OfflineMapPack } from '../../../lib/travel-assistant/offline-map';
import type { OpenMapPack } from '../lib/openMapOffline';

export type TravelMapCanvasProps = {
  center: Coordinates;
  places: Place[];
  selectedId?: string;
  location?: Coordinates | null;
  /** Directions use GeoJSON order, longitude before latitude. */
  route?: Array<[number, number]>;
  pack?: OpenMapPack | null;
  legacy?: OfflineMapPack | null;
  focusRequest: number;
  pinMode?: boolean;
  tileCategory?: string;
  tileQuery?: string;
  onTilePlaces?: (places: Place[]) => void;
  onSelect: (place: Place) => void;
  onPoint: (point: Coordinates, name?: string) => void;
  onMove: (point: Coordinates) => void;
  onUnavailable: () => void;
};
