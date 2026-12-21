import world from '../data/worldMapPaths.json';
import { ALPHA3_TO_GEO_ID } from '../data/countryCodes';
import { createAppDateFormatter } from './localeFormatting';
import { DATE_LOCALES, type AppLocale } from './locale';
import type { CardArtwork } from './explorerCollection';

const ink = '#07295a', gold = '#ffda35', paper = '#fffdf4';
const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';

// Only the opted-in, whitelisted display model reaches this renderer. The
// self-contained map also keeps the exported canvas independent of the network.
export function drawExplorerArtwork(canvas: HTMLCanvasElement, artwork: CardArtwork, locale: AppLocale, level: string) {
  const t = (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
  const { totals, handle, highlights } = artwork;
  const format = createAppDateFormatter(DATE_LOCALES[locale], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  canvas.width = 1080;
  canvas.height = 1920;
  const c = canvas.getContext('2d');
  if (!c) throw Error('canvas-unavailable');
  const label = (text: string, x: number, y: number, size: number, color: string, maxWidth = 890, weight = 730) => {
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = weight + ' ' + size + 'px ' + font;
    c.fillText(text, x, y, maxWidth);
  };
  const line = (d: string, color: string, width: number, dash: number[] = []) => {
    c.save();
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.setLineDash(dash);
    c.stroke(new Path2D(d));
    c.restore();
  };
  const disk = (x: number, y: number, r: number, color: string) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  };
  const dusk = c.createLinearGradient(0, 0, 390, 1920);
  dusk.addColorStop(0, '#061940');
  dusk.addColorStop(.36, '#1356ae');
  dusk.addColorStop(.67, '#0b4091');
  dusk.addColorStop(1, '#031b40');
  c.fillStyle = dusk;
  c.fillRect(0, 0, canvas.width, canvas.height);

  // A quiet chart grid and a flight arc on the unmarked atlas are decorative.
  c.save();
  c.translate(24, 444);
  c.scale(1.29, 1.29);
  const highlighted = new Set(highlights.map(row => ALPHA3_TO_GEO_ID[row.code]));
  for (const country of world) {
    const active = country.id === '000'
      ? country.name === 'Kosovo' && highlights.some(row => row.code === 'XKK')
      : highlighted.has(country.id);
    const path = new Path2D(country.d);
    c.fillStyle = active ? gold : '#3981cf';
    c.fill(path);
    c.lineWidth = .9;
    c.strokeStyle = '#1453a1';
    c.stroke(path);
  }
  c.restore();
  for (let i = 0; i < 7; i++) {
    const y = 460 + 78 * i;
    line('M0 ' + y + 'h1080', '#ddeeff20', 1.5);
  }
  for (let x = 60; x < 1080; x += 96) {
    line('M' + x + ' 460Q' + (x + (x - 540) * .15) + ' 700 ' + x + ' 928', '#ddeeff20', 1.5);
  }

  const title = t('KAŞİF KARTIM', 'MY EXPLORER CARD', 'KARTA IME E EKSPLORUESIT', 'CARDUL MEU DE EXPLORATOR');
  line('M375 133h330', gold, 6);
  label(title, 540, 217, 40, gold);
  label(level || t('Seyahatlerim', 'My travels', 'Udhëtimet e mia', 'Călătoriile mele'), 540, 324, 97, paper);
  if (handle) label(handle, 540, 415, 44, '#daebff', 830, 600);

  line('M-22 834 Q228 534 464 668 T865 565', '#f5fbff', 7, [8, 20]);
  disk(248, 635, 18, paper);
  disk(248, 635, 10, ink);
  c.save();
  c.translate(883, 553);
  c.rotate(-.87);
  c.fillStyle = gold;
  c.fill(new Path2D('M-60 -7 L-26 -10 -59 -79 -42 -79 20 -12 57 -10 Q93 0 57 10 L20 12 -42 79 -59 79 -26 10 -60 7 -82 28 -91 28 -79 0 -91 -28 -82 -28 Z'));
  c.restore();

  // Ticket stub with punched edges. Keep the essential information out of
  // the top and bottom zones occupied by story viewers' controls.
  const ticket = new Path2D('M113 927H967Q1010 927 1010 970V1361A29 29 0 0 0 1010 1419V1587Q1010 1630 967 1630H113Q70 1630 70 1587V1419A29 29 0 0 0 70 1361V970Q70 927 113 927Z');
  c.save();
  c.fillStyle = paper;
  c.shadowColor = '#031c4055';
  c.shadowBlur = 34;
  c.shadowOffsetY = 17;
  c.fill(ticket);
  c.restore();
  const metrics: [number, string][] = [
    [totals.countries, t('Ülke', 'Countries', 'Shtete', 'Țări')],
    [totals.cities, t('Şehir', 'Cities', 'Qytete', 'Orașe')],
    [totals.continents, t('Kıta', 'Continents', 'Kontinente', 'Continente')],
    [totals.routes, t('Rota', 'Routes', 'Rrugë', 'Trasee')],
    [totals.favourites, t('Favori', 'Favourites', 'Të preferuara', 'Favorite')],
    [totals.stamps, t('Damga', 'Stamps', 'Vula', 'Ștampile')],
  ];
  line('M385 980V1334M695 980V1334M121 1157H960', '#c7d5e1', 2.5);
  metrics.forEach(([value, name], i) => {
    const x = 230 + (i % 3) * 310, y = i < 3 ? 1034 : 1231;
    label(String(value), x, y, 95, ink, 267, 820);
    label(name, x, y + 73, 36, '#34577d', 273, 650);
  });
  line('M119 1390H961', '#91a9c4', 4, [9, 16]);
  if (highlights.length) {
    highlights.forEach(({ code, date, stamped }, i) => {
      const x = 540 + (i - (highlights.length - 1) / 2) * 290;
      if (!stamped) {
        label(code, x, 1492, 54, ink, 204);
        label(t('Elle eklendi', 'Manual entry', 'Shtuar manualisht', 'Manual'), x, 1545, 25, '#34577d', 225, 620);
        return;
      }
      c.save();
      c.translate(x, 1508);
      c.rotate((i % 2 ? 1 : -1) * .057);
      const color = ['#0e4d98', '#026e65', '#9b4352'][i];
      line('M-108 -77H108Q126 -77 126 -59V59Q126 77 108 77H-108Q-126 77 -126 59V-59Q-126 -77 -108 -77Z', color, 5);
      line('M-101 -65H101Q114 -65 114 -53V53Q114 65 101 65H-101Q-114 65 -114 53V-53Q-114 -65 -101 -65Z', color, 2, [5, 7]);
      label(code, 0, date ? -15 : 1, 56, color, 185);
      if (date) label(format(new Date(date + 'T12:00:00Z')), 0, 33, 26, color, 207, 620);
      c.restore();
    });
  } else if (totals.verified !== null) {
    label(t('DOĞRULANMIŞ ÜLKE', 'VERIFIED COUNTRIES', 'SHTETE TË VERIFIKUARA', 'ȚĂRI VERIFICATE'), 540, 1466, 31, '#34577d');
    label(String(totals.verified), 540, 1554, 88, '#1253aa');
  } else {
    label(t('Yeni rotalara', 'On to new journeys', 'Drejt udhëtimeve të reja', 'Spre noi călătorii'), 540, 1508, 54, ink);
  }
  label('LetsGo2Travel', 540, 1736, 52, paper, 740);
  line('M474 1806h132', gold, 5);
}
