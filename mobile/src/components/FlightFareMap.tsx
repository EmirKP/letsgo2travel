import { useState } from 'react';
import points from '../data/fareMapPoints.json';
import countries from '../data/worldMapPaths.json';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import type { FareCheck } from '../lib/alertWindow';
import { Icon } from './Icon';
import './flight-fare-map.css';

const airports: Record<string, number[]> = points;

// Fit just the selected pair so neighbouring airports remain distinguishable.
// This is a schematic connector, not a prediction of the flown path.
function frame(origin: number[], destination: number[]) {
  const dx = destination[0] - origin[0];
  const dy = destination[1] - origin[1];
  const scale = Math.min(186 / Math.max(Math.abs(dx), 1), 78 / Math.max(Math.abs(dy), 1), 36);
  const x = 160 - (origin[0] + dx / 2) * scale;
  const y = 87 - (origin[1] + dy / 2) * scale;
  const a = { x: 160 - dx * scale / 2, y: 87 - dy * scale / 2 };
  const b = { x: 320 - a.x, y: 174 - a.y };
  return { x, y, scale, a, b, showLine: Math.abs(dx) <= 400 };
}

function RouteDrawing({ check, fare }: { check: FareCheck; fare: string }) {
  const { x, y, scale, a, b, showLine } = frame(airports[check.from], airports[check.to]);
  const upward = a.y >= b.y;
  return <svg className="flight-fare-chart" viewBox="0 0 320 174" aria-hidden="true" focusable="false">
    <g transform={`translate(${x} ${y}) scale(${scale})`} className="flight-fare-land">
      {countries.map(country => <path key={country.name} d={country.d} vectorEffect="non-scaling-stroke"/>)}
    </g>
    {showLine && <path d={`M${a.x} ${a.y} Q${Math.abs(b.x - a.x) < 40 ? 193 : 160} 42 ${b.x} ${b.y}`}
      className="flight-fare-line" fill="none" strokeDasharray="5 4" strokeWidth="2.4" strokeLinecap="round"/>}
    <g transform={`translate(${a.x} ${a.y})`}>
      <circle r="5" stroke="white" strokeWidth="2" fill="#0c50b3"/>
      <rect x="-22" y={upward ? 9 : -31} rx="8" width="44" height="22" fill="#153459"/>
      <text y={upward ? 24 : -16} fill="#fff" textAnchor="middle" fontSize="11" fontWeight="750">{check.from}</text>
    </g>
    <g transform={`translate(${b.x} ${b.y})`}>
      <circle r="6" fill="#ffd620" stroke="#153459" strokeWidth="2.5"/>
      <rect x="-62" y={upward ? -39 : 10} rx="10" width="124" height="29" fill="#ffdd39" stroke="#fff" strokeWidth="1"/>
      <text y={upward ? -20 : 29} fill="#0e2a4d" textAnchor="middle" fontSize="11.5" fontWeight="800">
        {check.to}{fare.length <= 12 ? ' · ' + fare : ''}
      </text>
    </g>
  </svg>;
}

export default function FlightFareMap({ checks }: { checks: FareCheck[] }) {
  const { copy, locale, dateLocale } = useI18n();
  const label = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [selection, setSelection] = useState('');
  const [open, setOpen] = useState(false);
  const rows = checks.filter(check => Object.hasOwn(airports, check.from) && Object.hasOwn(airports, check.to));
  if (!rows.length) return null;
  const selected = rows.find(row => row.id === selection) || rows[0];
  const amount = new Intl.NumberFormat(dateLocale, { maximumFractionDigits: 2 });
  const fare = (row: FareCheck) => amount.format(row.price) + ' ' + row.currency;
  const day = (date: string) => formatAppDate(new Date(date + 'T12:00:00Z'), dateLocale,
    { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const departure = (row: FareCheck) => day(row.date) + (row.returnDate ? ' → ' + day(row.returnDate) : '');
  const route = (row: FareCheck) => row.from + ' → ' + row.to;
  return <details className="flight-fare-map" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <Icon name="map" size={20}/>
      <span>{label('Fiyat haritası', 'Fare map', 'Harta e çmimeve', 'Harta prețurilor')}</span>
      <Icon name="chevron" size={17}/>
    </summary>
    {open && <>
      <figure>
        <RouteDrawing check={selected} fare={fare(selected)}/>
        <figcaption aria-live="polite" aria-atomic="true">
          <strong>{route(selected)} · {fare(selected)}</strong>
          <time dateTime={selected.date}>{departure(selected)}</time>
          <small>{label('Son fiyat kontrolü', 'Last fare check', 'Kontrolli i fundit', 'Ultima verificare')}
            {' · '}<time dateTime={new Date(selected.at).toISOString()}>
              {formatAppDate(new Date(selected.at), dateLocale, {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'})}
            </time>
          </small>
        </figcaption>
      </figure>
      {rows.length > 1 && <ol aria-label={label('Takip edilen uçuşlar','Tracked flights','Fluturimet e ndjekura','Zboruri urmărite')}>
        {rows.map(row => <li key={row.id}>
          <button type="button" aria-pressed={selected.id === row.id} onClick={() => setSelection(row.id)}>
            <span>{route(row)}<time dateTime={row.date}>{departure(row)}</time></span>
            <strong>{fare(row)}</strong>
          </button>
        </li>)}
      </ol>}
      <p>{label('Yalnızca konumu ve kontrol edilmiş fiyatı bulunan alarmlar gösterilir. Fiyatlar değişebilir.',
        'Only alerts with mapped airports and checked fares appear here. Prices can change.',
        'Shfaqen vetëm njoftimet me aeroporte në hartë dhe çmime të kontrolluara. Çmimet mund të ndryshojnë.',
        'Apar doar alertele cu aeroporturi pe hartă și prețuri verificate. Prețurile se pot modifica.')}</p>
    </>}
  </details>;
}
