import { lazy, Suspense } from 'react';
import { isIOSNative } from '../lib/capacitor';
import { usesOpenJourneyMap } from '../lib/journeyMapRequest';
import { AppleJourneyMap } from './AppleJourneyMap';
import { NativeJourneyMap } from './NativeJourneyMap';
import type { JourneyMapProps } from './journeyMapTypes';

export type { JourneyMapPoint, JourneyMapStop, JourneyMapRoute, JourneyMapViewport, JourneyMapLabels, JourneyMapProps } from './journeyMapTypes';

const AndroidMap = lazy(() => import('./OpenJourneyMap').then(module => ({ default: module.OpenJourneyMap })));

/** Keep the renderer and the server's journey data provider on the same platform contract. */
export function JourneyMap(props: JourneyMapProps) {
  if (isIOSNative()) return <NativeJourneyMap {...props}/>;
  if (usesOpenJourneyMap()) return <Suspense fallback={<div className="journey-map-shell" aria-busy="true" aria-label={props.labels.map}/>}>
    <AndroidMap {...props}/>
  </Suspense>;
  return <AppleJourneyMap {...props}/>;
}
