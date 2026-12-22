import { isCalendarDate } from './dates';
import { DATE_LOCALES, type AppLocale } from './locale';
import { createAppDateFormatter } from './localeFormatting';
import { isNativePlatform, plugin } from './capacitor';

const taskText = {
  check: ['Giriş koşullarını kontrol et', 'Check entry rules', 'Kontrollo kushtet e hyrjes', 'Verifică regulile de intrare'],
  prepare: ['Başvuru dosyasını gözden geçir', 'Review application documents', 'Kontrollo dokumentet e aplikimit', 'Verifică dosarul de cerere'],
  review: ['Seyahat belgelerini kontrol et', 'Check travel documents', 'Kontrollo dokumentet e udhëtimit', 'Verifică documentele de călătorie'],
  renew: ['Pasaport yenilemeyi planla', 'Plan passport renewal', 'Planifiko rinovimin e pasaportës', 'Planifică reînnoirea pașaportului'],
} as const;
export type PrepTask = { kind: keyof typeof taskText; date: string };

export function taskName(kind: PrepTask['kind'], locale: AppLocale) {
  return taskText[kind][({ tr: 0, en: 1, sq: 2, ro: 3 } as const)[locale]];
}

export function beforeDay(day: string, days: number) {
  if (!isCalendarDate(day) || !Number.isInteger(days) || days < 0 || days > 365) return '';
  const time = new Date(day + 'T12:00:00Z');
  time.setUTCDate(time.getUTCDate() - days);
  return time.toISOString().slice(0, 10);
}

// Spacing suggestions for a personal checklist. These are never deadlines,
// processing estimates, or passport validity rules for a specific country.
export function suggestedTasks(departure: string, today: string, appointment = ''): PrepTask[] {
  if (!isCalendarDate(departure) || !isCalendarDate(today) || departure < today) return [];
  if (appointment && (!isCalendarDate(appointment) || appointment < today || appointment > departure)) return [];
  const target = appointment || departure;
  const prepDays = Math.round((Date.parse(target) - Date.parse(today)) / 86400000);
  const days = Math.round((Date.parse(departure) - Date.parse(today)) / 86400000);
  return [
    { kind: 'check', date: beforeDay(target, Math.min(prepDays, 30)) },
    { kind: 'prepare', date: beforeDay(target, Math.min(Math.floor(prepDays / 2), 14)) },
    { kind: 'review', date: beforeDay(departure, Math.min(Math.floor(days / 4), 3)) },
  ];
}

// Accept only the fixed localized task labels above. Never serialize a
// destination, passport expiry, account, letter, or user-supplied event text.
export function prepCalendar(tasks: readonly PrepTask[], locale: AppLocale, now = new Date()) {
  if (!tasks.length || tasks.length > 4 || new Set(tasks.map(task => task.kind)).size !== tasks.length) {
    throw Error('invalid-calendar-tasks');
  }
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const rows = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LetsGo2Travel//Travel prep//EN', 'CALSCALE:GREGORIAN'];
  for (const {kind, date} of [...tasks].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!Object.hasOwn(taskText, kind) || !isCalendarDate(date)) throw Error('invalid-calendar-task');
    const day = date.replaceAll('-', '');
    const title = taskName(kind, locale);
    if (!title) throw Error('unsupported-language');
    rows.push('BEGIN:VEVENT', 'UID:' + day + '-' + kind + '@letsgo2travel.com.tr',
      'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + day, 'SUMMARY:' + title,
      'CLASS:PRIVATE', 'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'TRIGGER:PT9H',
      'ACTION:DISPLAY', 'DESCRIPTION:' + title, 'END:VALARM', 'END:VEVENT');
  }
  return [...rows, 'END:VCALENDAR', ''].join('\r\n');
}

export async function exportPrepCalendar(tasks: readonly PrepTask[], locale: AppLocale) {
  const calendar = prepCalendar(tasks, locale);
  if (isNativePlatform()) {
    const native = plugin('JourneyMovie');
    if (!native?.shareCalendar) throw Error('calendar-unavailable');
    const result = await native.shareCalendar({calendar}) as {completed?: boolean} | undefined;
    return result?.completed !== false;
  }
  const href = URL.createObjectURL(new Blob([calendar], {type:'text/calendar;charset=utf-8'}));
  const link = document.createElement('a');
  link.download = 'LetsGo2Travel.ics';
  link.href = href;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 30000);
  return true;
}

type IntentDetails = { stay?: string; funding?: string; returnPlan?: string };
export function travelIntent(destination: string, purpose: string, start: string, end: string, locale: AppLocale, details: IntentDetails = {}) {
  const place = destination.trim(), reason = purpose.trim();
  const stay = details.stay?.trim(), funding = details.funding?.trim(), returnPlan = details.returnPlan?.trim();
  if (!place || !reason || !isCalendarDate(start) || !isCalendarDate(end) || end < start) return '';
  const format = createAppDateFormatter(DATE_LOCALES[locale], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const period = format(new Date(start + 'T12:00:00Z')) + ' – ' + format(new Date(end + 'T12:00:00Z'));
  return ({
    tr: [
      'Sayın Yetkili,', 'Konu — Vize başvurum için seyahat niyetim',
      period + ' tarihleri arasında ' + place + ' için bir seyahat planlıyorum. Seyahat amacım aşağıda yer almaktadır.',
      reason, 'Seyahat planım ve konaklama bilgilerim\n' + (stay || '[Güzergâh ve kalacağım yerler]'),
      'Masrafların karşılanması\n' + (funding || '[Finansman planım]'), 'Dönüş planım\n' + (returnPlan || '[Dönüş yolculuğum ve gerçek planlarım]'),
      'Başvurumu değerlendirmenizi rica ederim.\nSaygılarımla,\n[Ad soyad]',
    ],
    en: [
      'Dear Visa Officer,', 'Subject — Statement of travel intent',
      'I am planning a visit to ' + place + ' (' + period + '). The purpose of my trip is as follows.',
      reason, 'Itinerary and accommodation\n' + (stay || '[Where I plan to go and stay]'),
      'Travel expenses\n' + (funding || '[How I plan to cover costs]'), 'Return plans\n' + (returnPlan || '[My return journey and commitments]'),
      'Thank you for considering my application.\nYours faithfully,\n[Full name]',
    ],
    sq: [
      'I nderuar zyrtar i vizave,', 'Lënda — Qëllimi i udhëtimit',
      'Planifikoj të vizitoj ' + place + ' (' + period + '). Qëllimi i udhëtimit tim është si vijon.',
      reason, 'Itinerari dhe akomodimi\n' + (stay || '[Vendet ku planifikoj të shkoj dhe të qëndroj]'),
      'Shpenzimet\n' + (funding || '[Si do t’i mbuloj shpenzimet]'), 'Kthimi\n' + (returnPlan || '[Udhëtimi i kthimit dhe planet e mia]'),
      'Ju falënderoj për shqyrtimin e aplikimit tim.\nMe respekt,\n[Emri dhe mbiemri]',
    ],
    ro: [
      'Stimată doamnă, stimate domn,', 'Subiect — Scrisoare de intenție pentru viză',
      'Plănuiesc o vizită în ' + place + ' (' + period + '). Scopul călătoriei mele este următorul.',
      reason, 'Itinerar și cazare\n' + (stay || '[Locurile pe care le voi vizita și unde voi sta]'),
      'Cheltuieli\n' + (funding || '[Cum voi acoperi costurile]'), 'Întoarcere\n' + (returnPlan || '[Călătoria de întoarcere și planurile mele]'),
      'Vă mulțumesc pentru analizarea cererii mele.\nCu stimă,\n[Nume și prenume]',
    ],
  })[locale].join('\n\n');
}
