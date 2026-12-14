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
