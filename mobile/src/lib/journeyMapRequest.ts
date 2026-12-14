import { isNativePlatform, nativePlatform } from './capacitor';
export { findJourneyCentre } from '../../../lib/travel-assistant/journey-centres';

/** The renderer and its data requests must agree on the map source. */
export function usesOpenJourneyMap(): boolean {
  return typeof window !== 'undefined' && isNativePlatform() && nativePlatform() === 'android';
}
