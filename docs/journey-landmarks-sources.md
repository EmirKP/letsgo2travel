# Journey map landmarks

`mobile/src/data/journeyLandmarks.json` is an offline editorial snapshot dated 2026-12-14. It contains 3,591 named points in 205 country and territory code groups, including 231 in Türkiye. Coverage varies by region. The list includes both built and natural features. A point indicates a geographic reference and makes no claim about opening hours or access.

## Data and provenance

Names and WGS84 coordinates are derived from structured [Wikidata](https://www.wikidata.org/wiki/Help:Data_access) data under [CC0](https://creativecommons.org/publicdomain/zero/1.0/), queried via the [Wikidata Query Service](https://query.wikidata.org/) and the [QLever Wikidata index](https://qlever.dev/wikidata). The application reads the snapshot locally. It sends no coordinates or itinerary information to these services.

- For a normal identifier, uppercase the `q` to recover its Wikidata item. For a mnemonic identifier, use `source`. For example, `q615404` maps to [Anıtkabir](https://www.wikidata.org/wiki/Q615404), and `sultanahmet` maps to the [Blue Mosque](https://www.wikidata.org/wiki/Q80541).
- `cc` groups records for coverage checks using the project's two-letter codes. A cross-border feature has one representative group. Historic country codes were normalized to the modern location. Antarctic sites use AQ. The app selects points geographically.
- Coordinates are decimal degrees rounded to at most six places. Source precision varies. Large sites use a single point. [Topkapı Palace](https://www.wikidata.org/wiki/Q170495) uses its [Second Courtyard](https://www.wikidata.org/wiki/Q133817553) at 41.011951 N, 28.983604 E for the gate and courtyard miniature. [The Great Pyramid](https://www.wikidata.org/wiki/Q37200), [the Parthenon](https://www.wikidata.org/wiki/Q10288), [the Louvre Pyramid](https://www.wikidata.org/wiki/Q13397) and [the Temple of Kukulcán](https://www.wikidata.org/wiki/Q1128327) likewise anchor their own structures.
- `en` is the base name. The other labels come from Wikidata or short editorial translations in Turkish, Albanian and Romanian. Missing labels fall back to the base name. The highest-priority set has explicit labels in all four locales.
- The initial pool used place classes such as castles, museums, towers, gates, mosques, cathedrals, temples, historic sites and bridges with at least 12 Wikimedia sitelinks. A larger sitelink count generally increases priority. The selection also includes hand-picked travel destinations and sites in countries with little representation. The review merged repeat entities, removed nearby duplicates, and omitted known demolished or planned buildings. Historical ruins and archaeological sites may be included.
- `rank` ranges from 1 (highest display priority) to 5. Only identifiers with a registered model have an original 3D miniature. Other records provide map labels. These points are independent of tour stops.

## Maintenance

Use stable IDs to keep models connected to the correct places. For a new place, review the item's identity, present-day location, label, and adjacent entries. Prefer a specific structure over an administrative area. The following query can be pasted into the Wikidata Query Service to cross-check the two Istanbul landmarks and the courtyard.

```sparql
SELECT ?site ?coord ?label WHERE {
  VALUES ?site { wd:Q80541 wd:Q170495 wd:Q133817553 }
  ?site wdt:P625 ?coord .
  OPTIONAL {
    ?site rdfs:label ?label .
    FILTER(LANG(?label) IN ("tr", "en", "sq", "ro"))
  }
}
```

Wikidata WKT points list longitude before latitude. Write one JSON object per line. Run `node scripts/landmarks/check.mjs` at the repository root to check each coordinate, source ID, country code, label, and the key Istanbul anchors. The check is fully offline.

## Guided walks

The December 15 selection expands the gallery from 55 to 75 miniatures. The 20 additional sites in `cityLandmarkModels.ts` already had catalogue coordinates. Local geometry uses original shapes and colours, with details simplified for a small screen. For example, Sydney Harbour Bridge shows its central span and pylons, and the model for the Great Mosque of Samarra focuses on the Malwiya minaret. The gallery and the route view share the same model IDs. Only the route view's nearby subset is sent to the iOS map.

The featured models use `mobile/src/data/journeyGuides.json` for Wikidata IDs, article titles, suggested visit durations and Commons images. The 25, 45 and 90 minute stays are editorial estimates. Each record includes the Commons file page, creator, licence and licence link. Opening a model requests a 500 px thumbnail from Wikimedia without a referrer. The bundled guide text remains usable if the thumbnail fails. Original short descriptions and their sources are in `mobile/src/lib/landmarkStories.ts`.

The optional walking group uses a separate one-hour invitation. It carries a random 128-bit secret. The relay sees a hashed topic and AES-GCM encrypted messages. Members with the code can read the selected alias and the latest position rounded to four decimal places. The app sends updates only during foreground sharing and drops markers after 22 seconds without a fresh update. No group or GPS trail is saved to the trip. Closing the tour or hiding the app stops transmission. An invitation remains valid until its expiry even if the creator stops transmitting.
