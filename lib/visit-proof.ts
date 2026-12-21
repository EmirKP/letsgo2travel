import { geoContains, type ExtendedFeature } from "d3-geo";
import { ISO_COUNTRIES } from "./countries/isoSource";
import { visitCoast } from "../mobile/src/lib/visitCoasts";

const countries = new Map(ISO_COUNTRIES.map(c=>[c.alpha3,c.alpha2]));
const exact = (body:Record<string,unknown>,fields:string[]) =>
  Object.keys(body).length===fields.length && fields.every(k=>Object.hasOwn(body,k));

export async function visitCommand(input:unknown, networkCountry:string|null, now=Date.now()) {
  if (!input || typeof input!=="object" || Array.isArray(input)) return null;
  const body=input as Record<string,unknown>;
  const { action,code,visible,challenge,latCell,lonCell,accuracy,measured,offset }=body;
  if (action==="start" && exact(body,["action"])) return {p_action:action};
  if (typeof code!=="string" || !countries.has(code)) return null;
  if (action==="remove" && exact(body,["action","code"])) return {p_action:action,p_code:code};
  if ((action==="badge" || action==="socialBadge") && typeof visible==="boolean" && exact(body,["action","code","visible"]))
    return {p_action:action,p_code:code,p_visible:visible};
  if (action!=="verify" || !exact(body,["action","code","challenge","latCell","lonCell","accuracy","measured","offset"])
    || typeof challenge!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(challenge)
    || ![latCell,lonCell,accuracy,measured,offset].every(Number.isSafeInteger)
    || typeof measured!=="number" || measured < now-30000 || measured > now+3000
    || typeof offset!=="number" || offset < -840 || offset>720
    || typeof accuracy!=="number" || accuracy<1 || accuracy>600
    || typeof latCell!=="number" || typeof lonCell!=="number" || Math.abs(latCell)>=8900 || Math.abs(lonCell)>18000
    || countries.get(code)!==networkCountry) return null;

  // The provider sets the country header on ingress. Never accept a country hint from the client.
  const lat=latCell/100, lon=lonCell/100;
  const coast=await visitCoast(lat,lon,accuracy);
  const command={p_action:action,p_code:code,p_token:challenge,p_measured:measured,p_offset:offset};
  if (coast !== undefined) return coast && coast===networkCountry ? command : null;
  const features=(await import("../mobile/src/data/locationCountries.json")).default;
  const matches=features.filter(f=>geoContains(f as ExtendedFeature,[lon,lat]));
  if (matches.length!==1 || matches[0].properties.code!==networkCountry) return null;
  // The half diagonal of a 0.01 degree cell is at most 788 metres.
  const radius=(accuracy+800+1500)/111200;
  for (let i=0;i<16;i++) {
    const angle=i*Math.PI/8;
    if (!geoContains(matches[0] as ExtendedFeature,[lon+Math.cos(angle)*radius/Math.cos(lat*Math.PI/180),lat+Math.sin(angle)*radius])) return null;
  }
  return command;
}
