import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { readJourneyStamps, subscribeStamps, type CityStamp } from '../lib/journeyStamps';
import { Icon } from './Icon';
import './journey-stamps.css';

// Ink engravings drawn on a 48 × 40 grid. The first city per country is
// also its passport emblem. Existing stamps may have any of four local names.
// A city listed under more than one country in the local map catalogue
// can have a city-only seal without assigning a country emblem.
const engravings: [country:string|null, names:string, path:string][] = [
  // Eiffel Tower, Sultanahmet, Colosseum
  ['FRA','paris|parisi','M24 2v4m-1 0h2l1 11 3 8 8 10h-6q-7-10-14 0h-6l8-10 3-8zM18 25h12M20 17h8M3 35h42'],
  ['TUR','istanbul|stamboll|stambolli','M3 34h42M6 34V15l2-8 2 8v19m28 0V15l2-8 2 8v19M13 34V22q0-8 11-10 11 2 11 10v12M13 22h22M24 12V7M20 34v-5q4-6 8 0v5M5 20h6m26 0h6'],
  ['ITA','roma|rome','M4 34V12Q14 6 28 6v7q11 0 16 4v17zM4 24q21-9 40 0M10 32v-4q2-5 4 0v4M21 32v-5q3-6 6 0v5M34 32v-4q2-5 4 0v4M10 18v-3m6 1v-3m6 2v-3'],
  // Meru shrine, temple gate and lantern
  ['IDN','bali','M24 3v4M12 14q8-1 12-8 4 7 12 8zM9 21q8-1 11-7h8q3 6 11 7zM6 28q8-1 12-7h12q4 6 12 7zM15 28v6m18-6v6m-11-6v6h4v-6M5 34h38'],
  ['JPN','tokyo|tokio','M4 7q19 5 40 0l-3 6H7zM6 18h36M12 13l-2 22m6-22-1 22m17-22 1 22m3-22 2 22M6 35h36M24 13v5m-4 4q4-4 8 0v6q-4 5-8 0zM24 31v2'],
  // Sebilj fountain, Romanian Athenaeum, Pyramid of Tirana
  ['BIH','sarajevo|sarajeve|saraybosna','M23 3v4M13 14q1-7 10-7t11 7M6 17l7-4h21l8 4-5 3H11zM14 20v12h20V20M19 22v8m10-8v8m-6-5h2M10 32h28M6 35h36'],
  ['ROU','bucharest|bukres|bucuresti|bukuresht','M11 15q1-9 13-10 12 1 13 10v16H11zM7 21l17-9 17 9zM14 22v9m6-9v9m8-9v9m6-9v9M8 31h32M4 35h40M24 3v2'],
  ['ALB','tirana|tiran|tirane','M3 33l17-24h8l17 24zM11 33L22 9m-3 24 4-24m6 24L25 9m12 24L27 9M17 9h14M24 4v5M6 23l5-1m26 0 5 1'],
  // Kalemegdan, House of Blackheads, Gediminas Tower
  ['SRB','belgrade|belgrad|beograd','M4 35V12h4v4h4v-4h4v22m16 0V12h4v4h4v-4h4v23M4 34h40M16 22h16M20 34v-6q4-5 8 0v6M24 21V5l7 3-7 3M10 22v3m28-3v3'],
  ['LVA','riga|rige','M5 34V22h4v-6h4v-5h4V6l6 5v5h4v6h3v12M2 34h44M29 22l7-11 7 11v12M13 34v-6q4-5 8 0v6M17 17a2 2 0 1 0 0 4 2 2 0 1 0 0-4M36 11V5m0 18v4'],
  ['LTU','vilnius','M2 35q22-17 44 0M13 27V12l6-3h12l5 3v15M19 9v17M14 17h22M26 9V2l7 2-7 2M24 21v2m6-2v2m-6-10v1m6-1v1'],
  // Cathedral spire, Millenium Bridge, two round towers of Viru Gate
  ['FRA','strasbourg|strazburg|strasburg','M10 35V16l5-14 5 14v6h19v13M5 35h38M20 16h17v6M11 17h9m-5 8v5m-1-17h2M26 35v-5q3-7 6 0v5M25 16l5-6 5 6'],
  ['MNE','podgorica|podgorice','M3 30h42M8 35q5-3 10 0t10 0t10 0M11 30L17 4l2 26M17 5l26 25M18 11l17 19M18 18l9 12M17 6L5 30'],
  ['EST','tallinn|talin','M4 34V16h11v18M2 16L9 4l8 12M33 34V16h11v18M31 16l8-12 7 12M15 25h18M9 21v4m30-4v4M2 34h44M19 34v-3q5-8 10 0v3'],
  // Palace of Culture, St Mary's Basilica, Bratislava Castle, Gdańsk crane
  ['POL','warsaw|varsova|varshave|varsovia|warszawa','M24 2v6M4 35h40M7 35V25h6v-6h5V9h12v10h5v6h6v10M20 35v-9h8v9M24 12a3 3 0 1 0 .01 6A3 3 0 0 0 24 12M13 29v2m22-2v2'],
  ['POL','krakow|krakov|cracovia','M4 35h40M7 35V14h11v21M6 14l2-6 2 2 3-8 2 8 2-2 3 6M30 35V18h11v17M29 18q-1-6 6-9 8 3 7 9M35 9V5M18 22l6-6 6 6M22 35v-7h4v7M12 19v4m23 0v4'],
  ['SVK','bratislava|bratislave','M4 35V13l4-8 4 8v21M36 34V13l4-8 4 8v22M12 17h24M12 13h24M16 13V9l3-6 3 6v4M26 13V9l3-6 3 6v4M17 23v3m14-3v3M21 35v-5q3-5 6 0v5M3 35h42'],
  ['POL','gdansk','M5 35V21h9v13M34 34V21h9v14M10 21l6-12h16l6 12M15 19h18v6H15zM18 19V5h12v14M20 34v-9m8 9v-9M2 35h44M22 10v3m4-3v3'],
  // Belém tower, parliament, St Mark's patterned roof
  ['PRT','lisbon|lizbon|lisbone|lisabona|lisboa','M8 29V7h4v4h4V7h4v4h4V7h4v22M8 16h20M13 20v3m5-3v3m5-3v3M28 24h8v-5h6v10M35 19l4-6 4 6M5 29h39M4 34q5-3 10 0t10 0t10 0t10 0'],
  ['HUN','budapest|budapeste|budapesta','M2 34h44M4 34V20l3-9 3 9v13m28 0V20l3-9 3 9v14M10 25h7V16h14v9h7M17 16q0-7 7-10 7 3 7 10M24 3v3m-6 14h12m-9 14v-9h6v9M14 28v2m20-2v2'],
  ['HRV','zagreb','M6 34V24l6-12h21l8 12v10zM6 24h35M12 18l4-4 5 6 5-6 5 6 3-4M18 34v-4q5-6 10 0v4M28 12V7l5-5 5 5v11M29 8h9M10 28v2m26-2v2'],
  // Acropolis, Dom Luís bridge, Cardiff keep
  ['GRC','athens|atina|athine|atena|athina','M3 16L24 5l21 11zM6 20h36M8 20v11m6-11v11m7-11v11m6-11v11m7-11v11m6-11v11M6 31h36M3 35h42M24 10v2'],
  ['PRT','porto','M3 12h42M3 16h42M3 32h42M6 32c7-21 29-21 36 0M6 16v16m6-16v6m6-6v3m12-3v3m6-3v6m6-6v16M14 36h20'],
  ['GBR','london|londra|londer','M2 35h44M8 35V16h12v19M6 16l4-5 4-9 4 9 4 5M10 11h8M14 19a4 4 0 1 0 .01 8A4 4 0 0 0 14 19M14 20v3h2M20 25h8v-5l4-4 4 4v5h6v10M25 30v2m6-2v2m6-2v2'],
  ['GBR','cardiff|kardif','M5 34V14h7v6h14v-6h4v5h6v-5h5v20M12 19V9h4v3h5V9h5v11M14 21h10v13M17 34v-6q2-4 4 0v6M7 26h4m18-1v3m6-3v3M3 34h42'],
  // Fourvière, Charles Bridge, Brandenburg Gate, Atomium
  ['FRA','lyon|lion','M3 35h42M6 35V11l4-6 4 6v24m20 0V11l4-6 4 6v24M5 12h10m18 0h10M14 17l10-7 10 7v4H14M24 10V4M20 35v-6q4-6 8 0v6M10 19v5m28-5v5'],
  ['CZE','prague|prag|prage|praga|praha','M2 35h44M7 35V13h13v11m-14-11 3-9 4 5 4-5 4 9M13 17v4M7 25h38M10 35v-4q3-4 6 0v4M18 35q6-15 12 0m0 0q6-15 12 0M37 24v-9m-3 5h6'],
  ['DEU','berlin','M3 34h42M5 17h38L40 12H8zM8 21h32M9 21v13m6-13v13m6-13v13m6-13v13m6-13v13m6-13v13M18 12l-4-6 7 3 3-6 3 6 7-3-4 6'],
  ['BEL','brussels|bruksel|brukseli|bruxelles|brussel','M24 3a3 3 0 1 0 .01 6A3 3 0 0 0 24 3M8 11a3 3 0 1 0 .01 6A3 3 0 0 0 8 11M40 11a3 3 0 1 0 .01 6A3 3 0 0 0 40 11M24 17a3 3 0 1 0 .01 6A3 3 0 0 0 24 17M11 29a3 3 0 1 0 .01 6A3 3 0 0 0 11 29M37 29a3 3 0 1 0 .01 6A3 3 0 0 0 37 29M10 12l11-5m6 0 11 5M24 9v8m-13-2 10 4m6 0 10-4M8 17l2 12m30-12-2 12M14 30l8-8m4 0 8 8M14 33h20'],
  // St Stephen's, Hohensalzburg, viaduct, city walls
  ['AUT','vienna|viyana|vjena|vjene|viena|wien','M3 35h42M7 35V23l6-8 12 8v12M25 23l6-17 5 17v12m-8-13h7m-5 5v3m2-24V2M7 23h18M14 35v-6q3-5 6 0v6M36 26l5-8 3 8v9'],
  ['AUT','salzburg','M2 35q24-22 44 0M9 28V16h7V9h7v6h7v-5l4-4 4 4v18M15 21v-2m17 2v-2M5 16h11m14-6h8M2 22l4-7m36 8 4 5'],
  ['LUX','luxembourg|luksemburg|luxemburg','M2 15h44M2 19h44M5 35V19m37 0v16M5 35q4-29 9 0m0 0q10-30 20 0m0 0q4-29 8 0M27 15V7h7v8M34 10l5-7 4 7v5M18 35q5-3 11 0'],
  ['HRV','dubrovnik','M3 35q8-4 15 0t14 0t13 0M4 31V16l7-2 7 2v15M18 20h6v3h6v-3h5V9l4-5 4 5v22M4 30h39M11 20v4m28-11v3M20 19l6-8 6 8'],
  // City Hall, dragon, Promenade des Anglais
  ['SWE','stockholm|stokholm','M3 31h42M7 30V15h20v15M27 30V10h10v20M26 10l6-7 6 7M12 30v-6q2-5 4 0v6m3 0v-6q2-5 4 0v6M32 15v3M4 35h14m6 0h20'],
  ['SVN','ljubljana|lubjane','M2 34h44M9 31q13-2 10-14L10 6q15 2 18 12l5-8 3 4h8l-4 5h-6l-2 7 5 4M26 21l-4 10m5-1h-6M14 23q-12 3-8-7M26 13l-1-8 7 6'],
  ['FRA','nice|nisa|nice ville','M3 28h42M5 33q4-3 9 0t9 0t9 0t9 0M17 27q1-9-3-14m-9 6q4-9 10-6 6-4 11 4M5 10q4-6 10 3 0-9 7-8m12 11a5 5 0 1 0 .01 10A5 5 0 0 0 34 16'],
  // Belfast City Hall, Elbphilharmonie, Duomo, Bruges belfry
  ['GBR','belfast','M3 34h42M4 34V20l4-5 4 5v14M36 34V20l4-5 4 5v14M12 22h24M15 22V14h18v8M15 14Q16 6 24 6t9 8M24 6V3M18 26v8m6-8v8m6-8v8M4 22h8m24 0h8'],
  ['DEU','hamburg','M5 30V10q10 10 19-1 7 7 19-5v26zM5 22h38M12 17v2m7-2v2m7-4v4m8-6v6M5 35q4-3 9 0t9 0t9 0t9 0'],
  ['ITA','florence|floransa|firence|florenta|firenze','M2 35h44M12 35V23h24v12M10 23q1-11 14-16 13 5 14 16M17 23q0-9 7-16 7 7 7 16M22 7V3h4v4M16 28h16M4 35V14h6v9M3 10h8M36 28h7v7'],
  ['BEL','bruges|brugge','M4 35h40M7 35V23h10v12m14 0V23h10v12M17 23V13h14v10M20 13V7l4-4 4 4v6M24 16a2 2 0 1 0 .01 4A2 2 0 0 0 24 16M21 35v-8q3-5 6 0v8M6 27h9m18 0h9'],
  // Helsinki Cathedral, Puerta de Alcalá, Rialto Bridge
  ['FIN','helsinki','M4 35h40M8 31h32M10 31V20H6l4-7 4 7v10M34 30V20l4-7 4 7h-4v11M14 20l10-6 10 6zM18 14v-2a6 6 0 0 1 12 0v2M24 6V3M19 23v8m5-8v8m5-8v8'],
  ['ESP','madrid','M3 34h42M4 34V14h40v20M14 14V9h6l4-5 4 5h6v5M4 18h40M8 34v-9q3-7 6 0v9m6 0V24q4-8 8 0v10m6 0v-9q3-7 6 0v9'],
  ['ITA','venice|venedik|venetia|venezia','M2 31q22-17 44 0M3 25l17-11h8l17 11M5 34q19-17 38 0M19 21v-9q5-6 10 0v9M10 22v3m5-6v4m9-8v6m9-2v4m5-1v3M16 36h16'],
  // Ha'penny Bridge, Shandon tower, canal houses
  ['IRL','dublin','M2 33q22-26 44 0M3 26q21-22 42 0M9 21v5m7-9v5m8-7v6m8-4v5m7-1v5M24 15V8m-3-3h6v4h-6zM18 34h12M9 37h30'],
  ['IRL','cork|kork','M3 35h42M15 35V18h18v17M18 18v-6h12v6M20 12V8h8v4M24 8V3l6 2-6 2M24 21a4 4 0 1 0 .01 8A4 4 0 0 0 24 21M5 35V24h10m18 0h8v11'],
  ['NLD','amsterdam','M3 31V15l6-6 7 6v16m0 0V11h5V5h6v6h5v20m0 0V16l6-6 7 6v15zM8 19v3m15-7v4m4-4v4m10 0v3M6 35h9m5 0h10m5 0h8M21 31v-7h6v7'],
  // Sagrada Família, Jet d'Eau, Scottish castle
  ['ESP','barcelona|barselona|barcelone','M3 35h42M7 35l3-26 3 20 4-24 3 17 4-11 4 11 3-17 4 24 3-20 3 26M24 11V3m-3 3h6M18 35q6-17 12 0M24 21v2'],
  ['CHE','geneva|cenevre|gjeneve|geneve','M3 31h42M7 35h20m5 0h8M23 30Q23-4 31 8q2 3 1 7M26 30q0-12 2-14M3 25l8-9 10 9m10 0 6-7 8 8M18 6l-4 2-5-2'],
  ['GBR','edinburgh|edinburg','M2 35l11-11h20l13 11M7 29V16h6v-6h9v4h7V8l5-4 5 4v20M15 19v2m6-2v2m13-9v4M10 35l4-5h12l7 5M26 24v-6'],
  // Nyhavn, Oslo opera house
  ['DNK','copenhagen|kopenhag|kopenhage|copenhaga|kobenhavn','M3 27h42M5 27V14l5-6 5 6v13m0-11 5-5 5 5v11m0-8 6-7 6 7v8M10 17v3m10-2v3M28 31h15l-4 4h-8zM35 30V6l9 12h-9M4 33h14'],
  ['NOR','oslo','M2 31l26-18 17 18zM12 24l21-8 7 2v7M16 26l14-5 9 10M16 20V9h13v5M4 35h40M10 30l5-4'],
  // Trip centres and popular destinations outside the budget catalogue
  ['MDA','chisinau|kisinev|kishinev|kishinau|chisineu|kishinjov','M4 35h40M7 35V11h34v24M5 11h38l-5-5H10zM7 19h34M16 35v-8a8 8 0 0 1 16 0v8M24 12a3 3 0 1 0 .01 6A3 3 0 0 0 24 12M11 23v9m26-9v9'],
  ['TUR','antalya|antalia','M2 34h44M6 34V13h36v21M3 13l3-4h36l3 4M6 17h36M9 34v-9q4-8 8 0v9m3 0V23q4-9 8 0v11m3 0v-9q4-8 8 0v9M22 5h4'],
  ['TUR','bodrum','M3 31h42M7 31V17h13v7h10V12h5v4h4v-4h4v19M7 17l6-5 7 5M14 22v2m22 0v2M3 35q6-3 11 0t11 0t11 0t9 0M13 12V3l7 2-7 3'],
  ['TUR','kapadokya|cappadocia|capadocia|goreme|kapadokia','M9 23C-7 2 30-6 20 17l-5 6zM12 23Q6 1 13 4q6 0 1 19M4 13h17M10 27h5v4h-5zM20 35l7-16 7 16 5-11 5 11zM24 19l3-5 4 5zm12 5 3-4 3 4z'],
  ['XKK','pristina|prishtina|prishtine|pristine','M4 35h40M7 34V17h11v9h12V17h11v17M7 17a5.5 5.5 0 0 1 11 0m12 0a5.5 5.5 0 0 1 11 0M18 25V11a6 6 0 0 1 12 0v14M11 21v3m13-11v8m13 0v3M20 35v-5h8v5'],
  ['ARE','dubai|dubay','M3 35h42M12 35V25h5v-6h3v-7h4V2m0 7h3v7h3v7h4v12M24 12v23M5 35V21h4v14m29 0V14l5 7v14'],
  ['ESP','sevilla|seville|sevilja','M4 31V13h7v18M4 13l4-9 3 9M37 31V13h7v18m-7-18 3-9 4 9M11 21q13 5 26 0M11 26q13 5 26 0M18 23v-6q6-8 12 0v6M4 31q20 6 40 0M20 36h8'],
  ['JPN','kyoto|kioto','M24 2v6M12 12l12-5 12 5zM17 12l-7 6h28l-7-6M15 18l-7 6h32l-7-6M13 24l-7 6h36l-7-6M13 30v5h22v-5M23 30v5M3 35h42'],
  ['JPN','osaka','M4 35l5-8h30l5 8zM11 27v-7h26v7M8 20l9-6h14l9 6M15 15V9l9-5 9 5v6M12 9h24M14 14h20M20 23v3m8-3v3M24 4V2'],
  ['GEO','tbilisi|tiflis','M2 34h44M9 34V23l7-5v-6l8-6 8 6v6l7 5v11M16 12h16M24 2v4M13 24l11-7 11 7M19 34v-7q5-6 10 0v7M5 28h4m30 0h4'],
  ['AZE','baku|baki|bakı','M2 34h44M8 34Q4 18 17 11q-2 11 3 16M18 34Q16 15 30 4c-3 16 4 16 2 30M35 18q10 7 6 16M25 18v10'],
  ['USA','new york|new york city|nyc|nju-jorku|nju jork|nju jorku','M3 35h42M19 35V22h3V10h2V3m0 7h2v12h4v13M5 34V19h8v16m21-1V15h8v20M9 23v3m29-5v3M17 16l-5-5m19 1 4-5'],
  ['EGY','cairo|kahire|kairo','M2 33l16-25 16 25zM18 8l6 25M28 23l6-10 12 20H34M7 10a3 3 0 1 0 .01 6A3 3 0 0 0 7 10M11 36h22'],
  ['AUS','sydney|sidney','M2 31h44M6 35h36M13 31 4 15q18 0 21 16M19 18q0-8 6-13 9 9 7 21m-7 5q7-16 19-14l-7 14M18 31l-6-11m19 11 6-8'],
  ['THA','bangkok|bangkokut|bangkoku','M3 35h42M15 35l4-12 2-11 3-10 3 10 2 11 4 12M19 23h10M21 17h6M20 30h8M5 35l4-18 4 18m22 0 4-18 4 18M4 29h9m22 0h9'],
  ['HKG','hong kong|hongkong','M3 30h42M10 30V10l13 6v14L10 15l13 7-13 8M29 30V11q5-12 10 0v19M34 9v17M5 35h16m5 0h12'],
  ['MAC','macau|macao|makao','M4 35h40M6 31V19l6-2v-6h6l6-7 6 7h6v6l6 2v12zM8 21h32M13 16h22M24 11v1M12 25v3m24-3v3M20 31v-5q4-6 8 0v5'],
  ['SAU','mekke|mecca|meke|makkah','M11 30V14l13-4 13 4v16l-13 5zM24 10v25M11 19l13-4 13 4M4 30V11l2-6 2 6m32 0 2-6 2 6v19M30 29v-7l4 1v6'],
  ['MYS','kuala lumpur','M4 35h40M8 35V18h2v-6h3V8l2-6 2 6v4h3v6h2v17m4 0V18h2v-6h3V8l2-6 2 6v4h3v6h2v17M8 22h32M8 27h32M14 17v18m20-18v18'],
  // Home destinations. Santorini's chapel, cliffside homes and caldera.
  ['GRC','santorini|thira|fira|oia','M3 33h42M4 29V17h10v12m-10-12a5 5 0 0 1 10 0M9 12V5m-2 3h4M14 29V15h18v14m-18-14a9 9 0 0 1 18 0M23 6V2m-2 2h4M20 29v-6a3 3 0 0 1 6 0v6m6-9h7v5h5v4M5 37h13m6 0h13'],
  // Offline guide highlights. Taj Mahal, Giza sphinx, tilted Pisa tower, Rio, CN Tower.
  ['IND','agra|agra city','M2 35h44M5 34l1-21 2-5 2 5 1 21M37 34l1-21 2-5 2 5 1 21M13 35V21h22v14m-18-14Q12 13 24 6q12 7 7 15M24 6V2M20 35v-6l4-4 4 4v6M6 19h4m28 0h4'],
  ['EGY','giza|gize|gizeh|al jizah|el giza','M2 34h44M7 34l7-14-5-8 6-5h14l6 5-5 8 6 14M11 14h22M15 14l1 10 6 4 6-4 1-10M20 28v6h4v-6M18 18h1m6 0h1M21 23h2M34 23l5-9 7 15'],
  ['ITA','pisa|piza','M3 36h42M12 36 18 9l17 4-5 23M19 9l1-6 13 3-1 6M17 14l17 4M16 19l17 4M15 24l17 4M14 29l17 4M20 10l-4 19m9-18-4 19m9-18-4 19M21 36v-3'],
  ['BRA','rio de janeiro|rio|rio de janeiro city|rio de zhaneiro','M2 35l13-7h18l13 7M19 28l2-13-15-3V9h36v3l-15 3 2 13M21 9V6a3 3 0 0 1 6 0v3M24 17v8M6 27q2-12 8-6M33 23q8-13 11 4'],
  ['CAN','toronto|toronto city','M2 35h44M18 35l4-15h4l4 15M16 16l3-3h10l3 3-3 4H19zM16 16h16M24 13V2M22 10h4M4 35v-8h5v-6h5v14m20 0V23h7v12M24 24v10'],
  // Temple of Heaven, Washington Monument, Selimiye, Djenné and Hassan II mosques.
  ['CHN','beijing|pekin|peking|pekini|pequim|北京','M24 2v5M14 11l10-5 10 5H14M17 11v3l-6 4h26l-6-4v-3M15 18v3l-8 4h34l-8-4v-3M13 25v7h22v-7M22 32v-7m4 0v7M6 32h36M3 36h42M17 14h14M15 21h18'],
  ['USA','washington|washington dc|washington d.c.|washington d.c|vasington|uashington','M3 30h42M20 30l1-21 3-6 3 6 1 21M21 9h6M24 9v21M6 25q3-9 7 0m22 0q4-7 7 0M8 34h11m10 0h11M21 36h6'],
  ['TUR','edirne|adrianople|edirna|adrianopol','M2 35h44M4 35V12l2-8 2 8v23m32 0V12l2-8 2 8v23M10 35V15l2-7 2 7v20m20 0V15l2-7 2 7v20M14 23h20q0-11-10-11T14 23M24 12V7M21 35v-5q3-7 6 0v5M3 16h6m30 0h6'],
  ['MLI','djenne|jenne|dyenne','M2 34h44M5 34l2-21h6l2 21m4 0 2-25h6l2 25m4 0 2-21h6l2 21M10 13V8m14 1V3m14 10V8M4 18h12m2-3h12m2 3h12M4 23h12m2-2h12m2 2h12M15 34V24h4m10 0h4v10M23 34v-6h2v6'],
  ['MAR','casablanca|kazablanka|kasablanka|dar el beida','M3 34h42M6 34V10h10v24M9 10V5h4v5M11 5V2M6 14h10M9 18l4 5-4 5m4-10-4 5 4 5M16 22l13-9 13 9v12M16 22h26M23 34v-5q6-10 12 0v5M4 37h32'],
  // Shwedagon, Anıtkabir, Oriental Pearl Tower, Space Needle and Marina Bay Sands.
  ['MMR','yangon|rangoon|rangun','M2 35h44M5 31h38M8 27h32M12 27q8-4 9-12h6q1 8 9 12M20 15l4-13 4 13M18 20h12M4 27l2-13 3 13m30 0 3-13 2 13M21 10h6'],
  ['TUR','ankara|angora','M2 35h44M5 31h38M7 27V11h34v16zM7 16h34M12 16v11m5 0V16m5 0v11m5 0V16m5 0v11m5 0V16M3 27h42M24 11V3l9 2-9 2'],
  ['CHN','shanghai|sanghay|sangai|shangai|shangaj|上海','M2 35h44M16 2v7M16 9a4 4 0 1 0 .01 8A4 4 0 0 0 16 9M16 17v3m0 0a5 5 0 1 0 .01 10A5 5 0 0 0 16 20M13 29l-6 6m12-6 6 6M16 30v5M29 35V10l11 5v20M32 16h5l-2 5z'],
  ['USA','seattle|siatil','M2 35h44M13 35q11-12 3-17h16q-8 5 3 17M24 18v17M8 12h32l-8 6H16zM8 12l11-4h10l11 4M24 8V2M13 15h22M17 29h14'],
  ['SGP','singapore|singapur|singapour|singapori|singapura|新加坡','M3 11q4-6 13-5h29l-5 6H5zM8 12 5 31h8l2-19m6 0-2 19h8l1-19m6 0-1 19h9l-1-19M4 35q5-3 10 0t10 0t10 0t10 0M20 6V3m5 3V3'],
  // Kukulcán, Monas, Obelisco, İzmir Clock Tower and Tikal Temple I.
  ['MEX','chichen itza|chichenitza|piste','M2 35h44M5 35v-5h4v-5h4v-5h4v-5h14v5h4v5h4v5h4v5M18 15V7h12v8M16 7h16M22 15v-4h4v4M21 15l-4 20m10-20 4 20M20 20h8m-9 5h10m-11 5h12'],
  ['IDN','jakarta|cakarta|xhakarta|djakarta','M3 35h42M6 30h36M9 30l5-6h20l5 6M19 24l2-14h6l2 14M20 10h8M23 10q-7-4 2-8-1 4 3 4 1 3-2 4M24 14v7M12 32v2m24-2v2'],
  ['ARG','buenos aires|buenos ajres|buenos ayres','M2 35h44M20 35l1-27 3-5 3 5 1 27M24 8v27M3 30V19l8-4h5v14M32 29V16h9v4h4v10M7 22v3m5-4v3m25-3v3m4 0v2M4 32l11-3 4 1m10 0 4-1 11 3'],
  ['TUR','izmir|smyrna|smirna','M2 35h44M10 35V25h28v10M17 25V10h14v15M14 10l5-4h10l5 4zM24 6V2M24 13a3 3 0 1 0 .01 6A3 3 0 0 0 24 13M17 22h14M21 35v-5q3-5 6 0v5M9 25q2-7 8-4m14 0q6-3 8 4M14 28v4m20-4v4'],
  ['GTM','tikal|tikal national park','M4 35h40M9 34v-6h4v-6h3v-6h16v6h3v6h4v6M18 16V8h2V3h8v5h2v8M17 8h14M24 12v4M22 16l-4 19m8-19 4 19M14 24h6m8 0h6M9 30h10m10 0h10'],
  // Stonehenge, St Peter's, Willis Tower, Taipei 101, São Paulo Museum of Art.
  ['GBR','stonehenge|amesbury|salisbury','M2 34h44M5 34V18h6v16m26 0V18h6v16M3 18l1-5h9v5zM35 18v-5h9l1 5zM15 34l1-21h5l-1 21m8 0-1-21h5l1 21M13 13l1-6h19l2 6zM23 34v-9l2-2 1 11'],
  ['VAT','vatican city|vatican|vaticano|vatikan|vaticanul|vatikani|citta del vaticano|vatican city state','M3 35h42M7 35V22h34v13M13 22v-4h22v4M15 18q0-10 9-10t9 10M24 8V2m-2 2h4M20 18q0-7 4-10 4 3 4 10M7 26h34M12 26v9m5-9v9m14-9v9m5-9v9M21 35v-6h6v6'],
  ['USA','chicago|cikago|cikagoja|shikago','M3 35h42M7 35V23h7V13h7V8h12v12h6v15M21 8v27m-7-12v12m19-15v15M23 8V2m7 6V2M27 12v23M5 28h9m19-3h6M17 16v4'],
  ['TWN','taipei|taypey|taipei city|taibei|台北','M4 35h40M16 35l3-7h10l3 7M19 28l-3-5h16l-3 5M19 23l-3-5h16l-3 5M19 18l-3-5h16l-3 5M19 13l-3-5h16l-3 5M22 8V5h4v3M24 5V2M24 29v5'],
  ['BRA','sao paulo|san paulu','M2 34h44M8 34V8h32v26M3 12h42v13H3zM8 12v13m32-13v13M3 21h42M14 14v5m7-5v5m6-5v5m7-5v5M13 34l5-5h12l5 5M5 8h38'],
  // Old Bridge, Palace of Winds, Pyramid of the Sun, Gateway Arch, Sky Tower.
  ['BIH','mostar|mostari','M2 31h7q15-30 30 0h7M2 22h9q13-12 26 0h9M4 22V12l4-5 4 5v9m24 0v-9l4-6 4 6v10M3 12h10m22 0h10M8 16v2m32-2v2M8 35q4-2 8 0t8 0t8 0t8 0'],
  ['IND','jaipur|caypur|xhaipur','M3 35h42M5 35V19l4-4 4 4V13l5-5 5 5V8l3-5 4 5v5l4-4 4 4v6l3-4 3 4v16M5 21h39M5 28h39M9 24v1m6-1v1m6-1v1m6-1v1m6-1v1m6-1v1M17 15v2m9-6v6m8-2v2M21 35q3-9 6 0'],
  ['MEX','teotihuacan|san juan teotihuacan|san juan teotihuacan de arista','M2 35h44M3 35l6-8h30l6 8M8 27l5-7h22l5 7M12 20l5-6h14l5 6M17 14l3-4h8l3 4M22 14l-8 21m12-21 8 21M37 5a4 4 0 1 0 .01 8A4 4 0 0 0 37 5'],
  ['USA','st louis|st. louis|saint louis|st louis mo','M2 34h44M5 34Q12 5 24 5t19 29h-5Q33 8 24 8T10 34zM14 34v-6h6q4-9 8 0h6v6M24 23v-4M20 31h8'],
  ['NZL','auckland|okland|auckland city','M2 35h44M20 35l2-15h4l2 15M15 15h18l-4 5H19zM19 15v-4h10v4m-5-4V2M4 35V23h6v5h4v7m19 0V25l5-5 5 5v10M22 8h4'],
  // Brasília, Thessaloniki, spiral Malwiya, Golden Gate, Hassan Tower.
  ['BRA','brasilia|brazilia','M2 34h44M4 31Q21 22 15 7M44 31Q27 22 33 7M11 31Q23 20 20 7M37 31Q25 20 28 7M17 31Q23 21 24 7Q25 21 31 31M12 14h24M24 7V2m-3 2h6'],
  ['GRC','thessaloniki|selanik|salonika|selaniku|salonic|saloniki|θεσσαλονικη','M3 34h42M10 33V13h5v4h6v-4h6v4h6v-4h5v20M16 13V7h16v6M14 7h20M24 7V2l8 2-8 2M10 20h28M17 24v3m14-3v3M21 34v-6q3-5 6 0v6M6 37h30'],
  ['IRQ','samarra|samarra city|samerra','M2 35h44M5 35v-5h38v5M11 30l3-6 4-10 3-4V6q3-4 6 0v4l3 4 4 10 3 6M16 20l14-6M13 26l19-7M18 30l16-6M20 13l7-3M21 6h6'],
  ['USA','san francisco|san fransisko|san francisko','M2 28h44M10 34V6h5v28m18 0V6h5v28M10 12h5m18 0h5M10 19h5m18 0h5M2 22l8-15m5 0q9 30 18 0m5 0 8 15M19 18v10m5-6v6m5-10v10M4 36h40'],
  ['MAR','rabat|rabati','M2 35h44M16 35V5h16v30M14 5h20M16 10h16M20 14l8 8-8 8m8-16-8 8 8 8M5 35V21h5v14m28 0V21h5v14M3 21h9m24 0h9'],
  // Dense offline landmark groups. St Basil's, Dome of the Rock, India Gate, Angkor Wat, Luxor.
  ['RUS','moscow|moskova|moskva|moske|mosca|moscova|москва','M2 35h44M7 35V22h8v13m18 0V22h8v13M19 35V16h10v19M19 16q-7-4 5-11 12 7 5 11zM7 22q-6-4 4-10 10 6 4 10zm26 0q-6-4 4-10 10 6 4 10zM24 5V2M22 35v-7h4v7M11 27v3m26-3v3'],
  [null,'jerusalem|kudus|ierusalim|jeruzalem|jeruzalemi|yerushalayim|al quds|al-quds|ירושלים|القدس','M2 35h44M5 35V22l8-4h22l8 4v13M13 18a11 11 0 0 1 22 0M24 7V2M5 22h38M13 22v13m22-13v13M20 35v-7l4-3 4 3v7M9 26v5m30-5v5'],
  ['IND','delhi|new delhi|yeni delhi|deli|delhi i ri|deli i ri|noul delhi','M3 35h42M8 35V14h32v21M5 14h38M11 14V8h26v6M9 8h30M17 8V5h14v3M17 35V25a7 7 0 0 1 14 0v10M12 18v9m24-9v9M7 31h10m14 0h10'],
  ['KHM','siem reap|angkor|angkor wat','M2 35h44M4 31h40M6 31V22h36v9M8 22l3-12 4 12m18 0 4-12 3 12M16 22l4-9 1-5 3-5 3 5 1 5 4 9M19 16h10M20 11h8M21 31v-5l3-3 3 3v5M11 25v3m26-3v3'],
  ['EGY','luxor|luksor|el uksur|al uqsur','M3 35h42M5 35l3-19h12l-1 19m10 0-1-19h12l3 19M7 16h13m8 0h13M20 24h8M22 35V10l2-7 2 7v25M11 21h5l-3 6zM32 21h5l-3 6z'],
  // N Seoul Tower, Griffith Observatory, Table Mountain, St Isaac's, Duomo.
  ['KOR','seoul|seul|seuli|서울','M2 35q10-6 18-5h10l16 5M23 30V17h4v13M20 17l-2-5h14l-2 5zM25 12V2M22 8h6M3 27l17-10M11 23v3m-4 0h8v5H7zM35 29l5-9 5 12'],
  ['USA','los angeles|los anxhelos|los anxhelosi|hollywood','M2 35h44M4 35v-9h11v9m18 0v-9h11v9M5 26a4.5 4.5 0 0 1 9 0m20 0a4.5 4.5 0 0 1 9 0M15 35V19a9 9 0 0 1 18 0v16M14 19h20M18 23h12M20 27v8m8-8v8M24 10V5'],
  ['ZAF','cape town|cape town city|kapstadt|kaapstad|kejp taun','M2 28l7-7 6-12h18l3 9 4-3 6 13zM15 9l3 9-2 4m17-13-4 6 3 8M3 32q5-3 10 0t10 0t10 0t10 0M9 36h16m4 0h9M4 5h14m9 0h12'],
  ['RUS','saint petersburg|st petersburg|st. petersburg|sankt peterburg|sankt-peterburg|saint-petersbourg|sankt petersburg|san petersburgo|san pietroburgo|санкт-петербург','M2 35h44M4 23l20-7 20 7zM14 19V14a10 9 0 0 1 20 0v5M14 14h20M24 5V2M8 23v12m6-12v12m7-12v12m6-12v12m7-12v12m6-12v12M5 27V15l3-4 3 4v5m26 0v-5l3-4 3 4v12'],
  ['ITA','milan|milano|milani|milanoja','M2 35h44M5 35V13l4 6 3-10 3 8 5-5 4-9 4 9 5 5 3-8 3 10 4-6v22M5 23h38M13 19v16m22-16v16M20 35v-6l4-4 4 4v6M9 27v3m30-3v3M24 15v5'],
  // Treasury at Petra, Library of Celsus, Green Dome, Hiroshima and travertine pools.
  ['JOR','petra|wadi musa|wadi musa petra','M3 35h42M7 31h34M7 18h34M9 18V9l8-4v13m14 0V5l8 4v9M20 18V9a4 4 0 0 1 8 0v9M24 5V2M8 22h32M10 22v9m6-9v9m16-9v9m6-9v9M21 31v-6h6v6'],
  ['TUR','ephesus|efes|selcuk|efesus','M3 35h42M6 31h36M5 18h38M8 31V10h32v21M5 10l9-5 9 5m2 0 9-5 9 5M14 10v21m6-21v21m8-21v21m6-21v21M6 22h36M10 14h2m24 0h2'],
  ['SAU','medina|medine|medinah|madinah|al madinah|al madinah al munawwarah|المدينة المنورة','M2 35h44M4 35V11l3-8 3 8v24m28 0V11l3-8 3 8v24M3 14h8m26 0h8M10 26h28M13 26a11 11 0 0 1 22 0M24 15V9M20 5q-5 7 4 6M15 35v-5m6 5v-5m6 5v-5m6 5v-5'],
  ['JPN','hiroshima|hirosima|広島','M2 35h44M5 35V24h5v-5h5v16m18 0V19h6v5h4v11M15 35V15h18v20M15 15a9 10 0 0 1 18 0M20 15q4-19 8 0M17 10h14M15 20h18M20 24v3m8-3v3M22 35v-4h4v4'],
  ['TUR','pamukkale|hierapolis|denizli','M2 34h35q10-2 7-7H22q-8 0-7-5h15q11 0 11-6H25q-8 0-8-5h17q9 0 9-6H22L4 18v16M15 22v7H4M17 11v7H4M9 25h3m10 6h13m-9-12h8'],
  // Gateway of India, Koutoubia, Bet Giyorgis, Bellas Artes, National Mosque, Gran Torre.
  ['IND','mumbai|bombay|mumbay|mumbaji','M2 34h44M5 34V14h7V9h24v5h7v20M5 19h38M7 13V8l2-3 2 3v5m26 0V8l2-3 2 3v5M16 34v-7q8-15 16 0v7M9 34v-7q2-5 4 0v7m22 0v-7q2-5 4 0v7M17 13h14M5 37h38'],
  ['MAR','marrakech|marrakesh|marakes|marakesh','M2 35h44M8 35V13h15v22M7 13h17M12 13V7h7v6M15 7V2M8 18h15M12 27v-4q3-5 7 0v4M27 34q0-8 6-10-7-2-8 2m8-2q-4-7-8-4m8 4q2-7 9-5m-9 5q7-3 11 4'],
  ['ETH','lalibela|lalibala','M5 14l9-4 6 3V7l6-3 8 4-5 4 10 3-7 4-7-2-7 5zM5 14v12l13 9 14-5 7-5V15M18 22v13m14-16v11M10 22v3m4 0v3m9-4v4m5-6v4M18 16l8-5m-4 0 6 3'],
  ['MEX','mexico city|meksiko|meksika sehri|meksiko sehri|ciudad de mexico|cdmx','M2 35h44M5 35V21h8v-4h22v4h8v14M14 17a10 11 0 0 1 20 0M19 17q0-8 5-11 5 3 5 11M24 6V2M5 24h38M16 24v11m16-11v11M21 35v-6q3-5 6 0v6M10 28v3m28-3v3'],
  ['NGA','abuja|abuca|abuxha','M2 35h44M5 35V9l2-5 2 5v26m30 0V9l2-5 2 5v26M4 13h6m28 0h6M9 24h30M12 24q-1-9 12-14 13 5 12 14M24 10V6M17 24q1-8 7-14 6 6 7 14M15 35v-5l9-4 9 4v5'],
  ['CHL','santiago|santiago de chile|santiago del cile','M2 35h44M4 28l6-12 4 6 7-10 6 8 4-7 6 8M10 16l2 5M17 35V24h8v11M29 35l2-29 6-3 4 4 1 28zM37 3v32M30 19h11M4 35V25h7v10'],
  // Parliament House, Flinders Street, Canada Place, Rizal Monument, Vesuvius.
  ['AUS','canberra|kanberra|kanbera','M2 35h44M3 29l11-9h20l11 9M7 33V23M41 33V23M14 20l10-10 10 10M21 20l3-10 3 10M24 10V3l9 3-9 2M12 34v-9h24v9M17 25v9m7-9v9m7-9v9'],
  ['AUS','melbourne|melburn|melburni','M2 35h44M4 35V23h8V18a8 9 0 0 1 16 0v5h6V11h8v24M20 9V4M34 11l4-8 4 8M12 19h16M4 26h38M16 35v-4q4-7 8 0v4M38 15a2 2 0 1 0 .01 4A2 2 0 0 0 38 15M8 29v3m21-3v3'],
  ['CAN','vancouver|vankuver|vankuveri','M3 28h42l-5 4H6zM4 28Q12 25 14 9l5 19M17 23q8-4 10-18l5 23M31 24q8-3 10-15l3 19M27 5v23M14 9v19M41 9v19M4 36h20m5 0h13'],
  ['PHL','manila|manilla|maynila','M2 35h44M5 31h38M9 31l2-6h26l2 6M16 25l5-17 3-5 3 5 5 17M21 8h6M21 25v-6h6v6M24 15v1M5 25V11l7 3-7 3m38 8V11l-7 3 7 3'],
  ['ITA','pompeii|pompei|pompeji|pompeia','M2 35h44M3 23l15-13 6 4 5-3 16 12M8 35V19h5v16m22 0V19h5v16M5 19h11m16 0h11M18 35v-9h4v9m4 0V23h4v12M20 8q-5-4 3-5m3 6q7-2 4-6'],
  // Sümela's cliff walls, Göbekli Tepe's T-pillars, Kingdom Centre.
  ['TUR','trabzon|trebizond|sumela','M4 3l13 5-3 7 8 5-4 5 6 10H4M9 21l6-3h25l4 4v9H15l-6-5zM10 22h33M18 25v2m6-2v2m6-2v2m6-2v2M9 29l4 6m25-4-2 4M33 18v-6l4-3 4 3v6'],
  ['TUR','sanliurfa|urfa|gobekli tepe','M3 34q21-9 42 0M8 32V16H4V9h16v7h-5v14M29 29V11h-6V4h20v7h-7v20M28 15l4 5 5-5M10 22l4 3M19 35h10M5 6h11'],
  ['SAU','riyadh|riyad|riad|rijad','M2 35h44M13 35l3-31h16l3 31M16 9q8 23 16 0zM24 22v13M7 35V19l6-4M35 25l6-5v15M18 28h12'],
  // Hallgrímskirkja, Museum of Islamic Art, Sultan Qaboos Grand Mosque.
  ['ISL','reykjavik|rejkjavik','M3 35h42M5 35V24l5-4v15m4 0V15l5-6v26m10 0V9l5 6v20m4 0V20l5 4v11M19 9l5-6 5 6M24 9v7m-2 19v-7q2-4 4 0v7M24 19v3'],
  ['QAT','doha|dohe|dauha','M3 32h42M7 32V21h34v11M12 21V12h24v9M18 12V5h12v7M18 5l6 4 6-4M24 9v3M12 12l12 5 12-5M24 17v4M18 32v-7h12v7M4 36h13m7 0h16'],
  ['OMN','muscat|maskat|maskati','M2 34h44M5 34V12l3-9 3 9v22M4 17h8M14 34V21h29v13M17 21q0-9 11-13 11 4 11 13M28 8V4m0 4q-8 5-6 13m6-13q7 6 5 13M24 34v-6l4-4 4 4v6M18 26v3m20-3v3'],
  // Registan, Turtle Tower, Saigon Notre-Dame, Ha Long Bay.
  ['UZB','samarkand|samarqand|semerkant|samarkanda','M2 35h44M5 35V9h4v26M39 35V9h4v26M4 9l3-5 3 5m28 0 3-5 3 5M9 18h6m18 0h6M15 35V7h18v28M19 35V22q0-4 5-8 5 4 5 8v13M11 23v6m26-6v6'],
  ['VNM','hanoi|ha noi|hanoja','M5 34h38M8 34V24h32v10M12 24V16h24v8M17 16v-6h14v6M14 10q5 0 10-7 5 7 10 7M10 16h28M5 24h38M16 19v2m8-2v2m8-2v2M13 32v-4m11 4v-4m11 4v-4M10 37h24'],
  ['VNM','ho chi minh city|ho chi minh|saigon|sai gon|ho si min','M3 35h42M6 35V17l5-14 5 14v18M32 35V17l5-14 5 14v18M16 22l8-7 8 7M24 15v-4M5 18h12m14 0h12M11 22v4m26-4v4M21 35v-5q3-6 6 0v5M24 22v1'],
  ['VNM','ha long|halong|ha long bay','M3 31h42M5 31l2-14 4-8 5 3 3 19M17 20l4-3 3 1 3 13M31 31l2-18 5-9 4 8 2 19M9 33q4 3 8 0t8 0t8 0M33 19l4-4M23 11q3-4 6-3'],
  // Sheikh Zayed Mosque, Sigiriya, Kairouan, Fort Jesus, Monserrate.
  ['ARE','abu dhabi|abudhabi|abu dabi','M2 35h44M5 35V13l2-9 2 9v22m30 0V13l2-9 2 9v22M4 18h6m28 0h6M10 25h28M15 25q-3-7 9-15 12 8 9 15M24 10V5M19 35v-4q5-7 10 0v4M12 35v-5m24 5v-5'],
  ['LKA','sigiriya|sigirija','M3 35l9-6h22l11 6M9 30l-2-9 4-10 7-2h14l7 3 2 14-7 4M14 22l3-9m16 4 2 8M19 9V5h9v4M20 34l5-6h-6l5-7M21 17h6'],
  ['TUN','kairouan|kayrevan|al qayrawan','M2 35h44M7 35l2-19h12l2 19M11 16V9h8v7M12 9q0-5 3-6 3 1 3 6M22 24h21v11M27 24q0-7 7-9 7 2 7 9M14 35v-6h3v6M12 20h6M27 35v-5q2-4 4 0v5m4 0v-5q2-4 4 0v5'],
  ['KEN','mombasa|mombassa','M3 31l3-15 6-4 6 4h13l6-4 6 4 2 15H3M5 20h38M12 13v15m25-15v15M20 31v-5q4-5 8 0v5M24 16V4l8 3-8 3M6 35h13m7 0h17'],
  ['COL','bogota|santa fe de bogota','M2 35l10-8 9-4h8l17 12M16 25V13l7-7 7 7v11M23 7V2m-2 2h4M20 23v-6q3-4 6 0v6M30 13h7v12M34 12V8M3 16l13-5M6 16v4h5v-5M15 35l9-7h6'],
  // Cologne Cathedral, Mole Antonelliana, Alhambra, Château Frontenac, Machu Picchu.
  ['DEU','cologne|koln|kolonya|kelni','M2 35h44M6 35V20l5-17 5 17v15m16 0V20l5-17 5 17v15M4 20h14m12 0h14M16 24l8-9 8 9M20 35v-4l4-5 4 5v4M11 24v4m26-4v4M24 15v-4'],
  ['ITA','turin|torino|torin','M3 35h42M9 35V25h30v10M6 25h36M10 25q9-8 9-12h10q0 4 9 12M21 13V9h6v4M24 9V2M19 13l5-7 5 7M14 29v4m6-4v4m8-4v4m6-4v4'],
  ['ESP','granada|granade','M2 35h44M4 29h40M6 29V14h4v3h4v-3h4v15M18 20h11V9h4v3h5V9h4v20M7 35l3-6m28 6-3-6M23 29v-5q2-4 4 0v5M12 21v3m22-8v3m4-3v3M3 12l13-8 10 5'],
  ['CAN','quebec city|quebec|kebek','M3 34h42M5 34V22l4-6 4 6v12M13 23h6V14l5-10 5 10v20M29 20h8l3-7 3 7v14M17 14h14M9 25v4m15-11v4m0 4v3m11-5v4m5-4v4M15 34v-6'],
  ['PER','machu picchu|macchu picchu|macu picchu','M3 27l9-12 5 4L26 4l7 13 6-6 6 12M14 27h28M7 30h20m5 0h10M3 34h42M12 26v-5l6-4 5 4v5M29 27l2-5h9v5M23 15l3-6'],
  // Ulu Cami, Mevlâna Museum and the 1915 Çanakkale suspension bridge.
  ['TUR','bursa|prusa','M2 35h44M4 35V14l2-9 2 9v21m32 0V14l2-9 2 9v21M3 17h6m30 0h6M8 23h32M9 22q5-11 10 0 5-14 10 0 5-11 10 0M14 28v2m20-2v2M20 35v-5l4-4 4 4v5'],
  ['TUR','konya|iconium','M2 35h44M5 35V18l2-8 2 8v17m-5-14h6M11 35V24h30v11M19 24v-6l6-14 6 14v6M18 18h14M22 18l3-14 3 14M11 24q4-10 8 0m12 0q5-10 10 0M22 35v-5q3-5 6 0v5'],
  ['TUR','canakkale|dardanelles','M2 25h44M11 31V6h3v25m20 0V6h3v25M2 21Q7 17 11 9m3 0q10 24 20 0m3 0q4 8 9 12M6 18v7m13-7v7m5-4v4m5-7v7m13-7v7M3 34q5-3 10 0t10 0 10 0 10 0'],
  // Skopje Fortress, Alexander Nevsky Cathedral, Berat Citadel and Kotor Cathedral.
  ['MKD','skopje|uskup|shkup|shkupi|scopje|скопје','M2 35l12-3 12-4 20-2M6 34V16h4v3h4v-3h4v14M18 22l11-5V8h4v3h5V8h4v18M28 18v10M10 24v3m23-10v3M21 30v-4q2-5 4-2v5M8 8l7-3 6 3'],
  ['BGR','sofia|sofya|sofje|софия','M2 35h44M4 35V24q5-8 10 0v11m20 0V24q5-8 10 0v11M14 26V15h20v11M16 15q0-7 8-9 8 2 8 9M24 6V2m-2 2h4M19 20v3m5-3v3m5-3v3M4 27h10q10-6 20 0h10M21 35v-4a3 3 0 0 1 6 0v4'],
  ['ALB','berat|berati','M2 35l10-8 9 1 8-6 17 13M7 30V18h8v9m0-6h6V11h3v3h5v-3h4v12M33 18h7v12M25 19h3M10 23v2M14 35l8-4 7 4M3 10l6-4 7 5'],
  ['MNE','kotor|kotorri|cattaro','M2 35h44M5 35V10h9v25M34 35V10h9v25M6 10l4-7 3 7m22 0 4-7 3 7M5 20h9m20 0h9M9 14v3m30-3v3M14 24q10-13 20 0M14 27h20M20 35v-4q4-5 8 0v4M24 19v4'],
  // St John's Co-Cathedral, Nicosia's former St Sophia, Blue Mosque and Mariinskyi Palace.
  ['MLT','valletta|valeta|valetta|il-belt valletta','M3 35h42M5 35V12h9v23M34 35V12h9v23M5 12q4-9 9 0m20 0q4-9 9 0M9 16v3m30-3v3M14 16h20M20 16l4-5 4 5M4 23h40M19 35v-8h10v8M9 28h1m28 0h1M22 23v-3h4v3'],
  ['CYP','nicosia|lefkosa|lefkosia|nikozia|nicosie|λευκωσια','M3 35h42M6 35V12l3-10 3 10v23m24 0V12l3-10 3 10v23M5 16h8m22 0h8M12 21l12-9 12 9M12 25h24M24 17l3 3-3 3-3-3zM17 35v-5l2-2 2 2v5m6 0v-5l2-2 2 2v5'],
  ['ARM','yerevan|erevan|erivan|jerevan|երեվան','M2 35h44M4 35V19h12V15q-2-6 7-11 9 5 7 11v4h13v16M16 15h14M16 19h14v16M19 35v-7q0-3 4-6 4 3 4 6v7M35 19V9l2-6 2 6v10M8 35v-8h4v8m22 0v-8h5v8'],
  ['UKR','kyiv|kiev|kiiv|kijev|kievul|київ','M2 34h44M4 34V19h11v-7h18v7h11v15M13 12h22M17 12l7-7 7 7M22 7l2-4 2 4M15 23h18M4 26h10m20 0h10M9 21v2m30-2v2M19 16v4m5-4v4m5-4v4M20 34v-6q4-5 8 0v6'],
  // Bayterek, El Capitolio, Sükhbaatar Square, Martyrs' Memorial and Al-Amin Mosque.
  ['KAZ','astana|nur sultan|nur-sultan|астана','M6 35h36M15 31h18M19 31l-4-17 9 6 9-6-4 17M24 20v11M24 4a7 7 0 1 1-.01 14A7 7 0 1 1 24 4M11 13l8 10m18-10-8 10M3 35V25h5v10m31 0v-7h6v7'],
  ['CUB','havana|la habana|habana|havane','M2 36h44M5 32V20h10l9-5 9 5h10v12M13 32V21h22v11M17 21v11m5-11v11m5-11v11m5-11v11M17 18v-6h14v6M18 12q0-7 6-8 6 1 6 8M24 4V1M3 32h42M10 25v3m28-3v3'],
  ['MNG','ulaanbaatar|ulan bator|ulan-bator|ulanbator|ulaan baatar|улаанбаатар','M2 34h44M4 34V19h12l8-6 8 6h12v15M2 19h13m18 0h13M8 23v6m32-6v6M13 23v6m22-6v6M17 21h14M17 34v-4h14v4M20 30l-2-5 7 1 3-4 2 4-2 4M24 13V4l8 3-8 3'],
  ['DZA','algiers|alger|cezayir|algeria|algjer','M4 35h40M10 35Q25 22 22 4l2-2 2 2q-3 18 12 31M15 35l9-14 9 14M24 21v14M5 31l10-7m28 7-10-7M19 20h10M22 11h4'],
  ['LBN','beirut|beyrut|bejrut|beirutul|بيروت','M2 35h44M4 35V12l2-9 2 9v23m32 0V12l2-9 2 9v23M10 26V15l2-8 2 8v7m20 0v-7l2-8 2 8v11M8 26h32M14 26v-5h20v5M15 21q1-9 9-10 8 1 9 10M24 11V7M19 35v-4q5-6 10 0v4'],
  // Boudhanath, Kuwait Towers, Pha That Luang and Nkrumah Mausoleum.
  ['NPL','kathmandu|katmandu|katmandou','M3 35h42M7 31h34M10 31q2-12 14-12t14 12M19 19V13h10v6M20 13l4-11 4 11M22 16h.2m3.6 0h.2M5 23l14-10m10 0 14 10M8 21v4m7-8v4m18-4v4m7-1v5'],
  ['KWT','kuwait city|kuveyt|al kuwayt|kuvajt','M4 35h40M14 35l1-10m4 0 1 10M17 11V3M17 10a3 3 0 1 1-.1 6A3 3 0 1 1 17 10M17 16a5 5 0 1 1-.1 10A5 5 0 1 1 17 16M29 35l1-9m2 0 1 9M31 18V9M31 18a4 4 0 1 1-.1 8A4 4 0 1 1 31 18M39 35V16'],
  ['LAO','vientiane|vientian|viang chan','M3 35h42M6 31h36M9 31V21l3-7 3 7v10m18 0V21l3-7 3 7v10M15 27h18M16 27l3-9 5-16 5 16 3 9M19 18h10M21 22h6M21 31v-4m6 0v4M3 24l6 4m30 0 6-4'],
  ['GHA','accra|akra','M3 35h42M7 31h34M12 31l5-16-5-6 10 5v17m4 0V14l10-5-5 6 5 16M15 26h7m4 0h7M24 2l1 3h4l-3 2 1 4-3-2-3 2 1-4-3-2h4z'],
];

const byCity = new Map<string,string>();
const byCountry = new Map<string,string>();
const normalizeCity = (key:string) => key.split(',')[0].normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replaceAll('ı','i').trim().replace(/\s+/g,' ');
for(const [code, aliases, path] of engravings){
  for(const alias of aliases.split('|')) byCity.set(normalizeCity(alias),path);
  if(code && !byCountry.has(code)) byCountry.set(code,path);
}

export function CountryEngraving({code}:{code:string}){
  const d=byCountry.get(code);
  return d?<svg className="dp-engraving" viewBox="0 0 48 40" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>:null;
}

function stampGlyph(key:string){
  const drawing=byCity.get(normalizeCity(key));
  if(drawing)return drawing;
  const motifs=[
    'M4 32h40M9 32V17l15-9 15 9v15M7 17h34M16 17v15M24 17v15M32 17v15',
    'M4 32l12-19 8 13 7-10 13 16H4M10 23l6-2 5 1M30 9a4 4 0 1 1 8 0a4 4 0 1 1-8 0',
    'M3 30h42M7 30V12h3v3h4v-3h3v17m14 0V12h3v3h4v-3h3v18M17 23a7 7 0 0 1 14 0M3 36q6-4 12 0t12 0t12 0',
    'M7 32h34m-31 0V19h8v13m0-16 6-10 6 10v16H18V16h12m0 3h8v13M24 6V3M24 21v5',
  ];
  return motifs[Array.from(key).reduce((h,c)=>h+c.charCodeAt(0),0)%motifs.length];
}

const stampDateOptions = {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'} as const;

function StampFace({stamp,format,current}:{stamp:CityStamp;format:(date:Date)=>string;current?:boolean}){
  const date=format(new Date(stamp.date+'T12:00:00Z'));
  return <div className="l2t-stamp" aria-current={current}>
    <svg viewBox="0 0 48 40" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={stampGlyph(stamp.key)}/></svg>
    <strong>{stamp.city}</strong><time dateTime={stamp.date}>{date}</time>
  </div>;
}

export function CitySeal({stamp,current}:{stamp:CityStamp;current?:boolean}){
  const {dateLocale}=useI18n();
  const format=useMemo(()=>createAppDateFormatter(dateLocale,stampDateOptions),[dateLocale]);
  return <StampFace stamp={stamp} format={format} current={current}/>;
}

export function JourneyStampCollection({ownerId}:{ownerId?:string|null}){
  const [revision,refresh]=useState(0);
  useEffect(()=>subscribeStamps(ownerId,()=>refresh(n=>n+1)),[ownerId]);
  const stamps=useMemo(()=>readJourneyStamps(ownerId),[ownerId,revision]);
  if(!stamps.length)return null;
  return <StampBook key={ownerId||'guest'} stamps={stamps}/>;
}

// Mobile WebKit can skip a scrollable region in its Tab order. Leave native
// disclosure keys and page navigation alone unless moving inside this book.
function navigateStamps(event: KeyboardEvent<HTMLDetailsElement>) {
  const book = event.currentTarget;
  if (!book.open || event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
  if (event.key !== 'ArrowDown' && event.key !== 'Escape') return;
  const summary = book.querySelector('summary');
  const grid = book.querySelector<HTMLElement>('[role="region"]');
  if (!summary || !grid) return;
  if (event.key === 'ArrowDown' && event.target === summary && grid.scrollHeight > grid.clientHeight) {
    event.preventDefault();
    grid.focus();
  } else if (event.key === 'Escape' && event.target === grid) {
    event.preventDefault();
    event.stopPropagation();
    summary.focus();
  }
}

function StampBook({stamps}:{stamps:CityStamp[]}){
  const {copy,locale,dateLocale}=useI18n();
  // Mount on activation, before the first open frame. The toggle event is
  // also needed for programmatic opens. Native close preserves scroll.
  const [hasOpened,setHasOpened]=useState(false);
  const seals=useMemo(()=>{
    if(!hasOpened)return null;
    const format=createAppDateFormatter(dateLocale,stampDateOptions);
    return stamps.map(stamp=><StampFace key={stamp.key} stamp={stamp} format={format}/>);
  },[hasOpened,stamps,dateLocale]);
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const title=t('Şehir pasaportum','City passport','Pasaporta e qyteteve','Pașaportul orașelor');
  return <details className="l2t-collection" onKeyDown={navigateStamps} onToggle={event=>{if(event.currentTarget.open)setHasOpened(true);}}>
    <summary aria-keyshortcuts="ArrowDown" onClick={()=>setHasOpened(true)}>
      <Icon name="passport"/><strong>{title}</strong><b>{stamps.length}</b><Icon name="chevron" size={16}/>
    </summary>
    {seals&&<div tabIndex={0} role="region" aria-label={title} aria-keyshortcuts="Escape">{seals}</div>}
    <small>{t('Bu cihazda tamamladığın her şehir için bir damga.','One stamp per city you complete on this device.','Një vulë për çdo qytet që përfundon në këtë pajisje.','Câte o ștampilă pentru fiecare oraș, pe acest dispozitiv.')}</small>
  </details>;
}
