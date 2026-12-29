import { useCallback } from "react";
import { requestJson } from "../lib/api";
import { DateTimeField } from "./DateTimeField";
import { ItineraryEditor, type ItineraryProps, type RouteRequest } from "./ItineraryEditor";

export function SharedItinerary({ accessToken, ...props }: ItineraryProps & { accessToken: string; active?: boolean }) {
  const request = useCallback<RouteRequest>((path, options) => requestJson(path, {
    ...options, cache: "no-store", headers: { Authorization: "Bearer " + accessToken },
  }), [accessToken]);
  return <ItineraryEditor key={props.trip.id} {...props} request={request} DateField={DateTimeField}/>;
}
