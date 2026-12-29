/** The public destination is encoded in history, so refresh and Back retain it. */
export function cityCodeFromUrl(value: string): string | null {
  try {
    const hash = new URL(value, 'https://app.invalid').hash;
    return /^#\/?city\/([a-z0-9]{3})$/i.exec(hash)?.[1].toUpperCase() || null;
  } catch { return null; }
}

export function cityHash(code: string): string {
  if (!/^[A-Z0-9]{3}$/.test(code)) throw new Error('invalid_destination');
  return `#city/${code}`;
}

/** Country selection is part of catalogue history, not a different city. */
export function cityCountryFromUrl(value: string): string | null {
  try {
    const hash = new URL(value, 'https://app.invalid').hash;
    return /^#\/?cities\/([a-z]{2})$/i.exec(hash)?.[1].toUpperCase() || null;
  } catch { return null; }
}

export function cityCatalogueHash(countryCode?: string | null): string {
  if (!countryCode) return '#cities';
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error('invalid_country');
  return `#cities/${countryCode}`;
}

/** Keep only public catalogue codes, never a node, typed text or a DOM path. */
export function cityReturnControl(main: HTMLElement | null) {
  const control = main?.ownerDocument?.activeElement;
  if (!control || !main?.contains(control) || !control.matches('button:focus-visible')) return;
  if (control.matches('.rh-city-view-all')) return '.rh-city-view-all';
  if (control.matches('.city-discovery-search-all')) return '.city-discovery-search-all';
  const country = control.getAttribute('data-country');
  if (country && /^[A-Z]{2}$/.test(country)) return `.city-discovery-country-card[data-country="${country}"]`;
  const city = control.getAttribute('data-city');
  if (city && /^[A-Z0-9]{3}$/.test(city)) return `.city-discovery-card[data-city="${city}"]`;
  const home = control.closest('[data-home-city-code]')?.getAttribute('data-home-city-code');
  if (home && /^[A-Z0-9]{3}$/.test(home)) return `[data-home-city-code="${home}"] .rh-city-card`;
}
