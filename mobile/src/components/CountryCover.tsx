import { useEffect, useState } from 'react';
import { alpha3ToGeoId } from '../data/countryCodes';
import { alpha3FromAlpha2 } from '../data/countryIso';
import { CountryFlag } from './CountryFlag';
import './country-cover.css';

type Shape = { code:string; path:string; viewBox:string };

// Reuse the offline passport atlas. Some island states have no geometry at
// this scale, and several disputed territories share the same numeric ID.
async function shapeFor(code:string): Promise<Shape | null> {
  const id = alpha3ToGeoId(code);
  if (!id) return null;
  const atlas = (await import('../data/worldMapPaths.json')).default;
  const path = atlas.find(row => id === '000' ? code === 'XKK' && row.name === 'Kosovo' : row.id === id)?.d;
  if (!path) return null;
  let west=Infinity, north=Infinity, east=-Infinity, south=-Infinity;
  // The atlas contains only absolute M/L segments followed by Z.
  for (const point of path.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)) {
    const x = Number(point[1]), y = Number(point[2]);
    west=Math.min(west,x); east=Math.max(east,x);
    north=Math.min(north,y); south=Math.max(south,y);
  }
  const width=east-west, height=south-north;
  // For a date-line split a globe is clearer than two distant specks.
  if (!(height>0 && width>0) || width > 700) return null;
  const pad = Math.max(height,width)*.045;
  return { code, path, viewBox:[west-pad,north-pad,width+2*pad,height+2*pad].join(' ') };
}

export function CountryCover({ code, country, backdrop=false }: { code:string; country:string; backdrop?:boolean }) {
  const iso = alpha3FromAlpha2(code);
  const [shape,setShape]=useState<Shape|null>(null);
  useEffect(()=>{
    let current=true;
    if (iso) void shapeFor(iso).then(value=>{ if (current) setShape(value); }).catch(()=>{ /* Keep the offline globe. */ });
    return ()=>{ current=false; };
  },[iso]);
  if (!iso) return null;
  return <div className={backdrop ? 'country-cover is-backdrop' : 'country-cover'} data-country={iso}
    role={backdrop ? undefined : 'img'} aria-label={backdrop ? undefined : country} aria-hidden={backdrop || undefined}>
    <svg className="country-cover-grid" viewBox="0 0 160 160" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="80" cy="80" r="73"/><ellipse cx="80" cy="80" rx="38" ry="73"/>
      <path d="M7 80H153M80 7V153M17 44Q80 25 143 44M17 116Q80 135 143 116"/>
    </svg>
    {shape?.code===iso && <svg className="country-cover-shape" viewBox={shape.viewBox} aria-hidden="true">
      <path d={shape.path} vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
    </svg>}
    {!backdrop && <>
      <span aria-hidden="true"><CountryFlag code={iso}/>{iso}</span>
      <svg className="country-cover-flight" viewBox="0 0 146 36" fill="none" aria-hidden="true">
        <path stroke="currentColor" strokeDasharray="3 5" strokeWidth="1.6" d="M0 14Q44 45 107 15"/>
        <path fill="currentColor" d="M109 11l8 1 7-4-12-6 5-2 16 5 8-3q6-1 4 3l-10 6-7 14-5 2 3-13-9 3-6-2Z"/>
      </svg>
      <strong>{country}</strong>
    </>}
  </div>;
}
