export const plugTypes = "ABCDEFGHIJKLMNO".split("");

// This compares connector shapes only. Variants (such as L 10 A / 16 A)
// and grounding must be verified on the actual equipment.
// https://www.worldstandards.eu/electricity/plugs-and-sockets/
// https://www.electricalsafetyfirst.org.uk/safety-advice/products-and-appliances/gadgets-entertainment/travel-adaptors
const accepted: Record<string, string> = {
  A: "A", B: "AB", C: "C", D: "D", E: "CEF", F: "CEF", G: "G", H: "CH",
  I: "I", J: "CJ", K: "CK", L: "CL", M: "M", N: "CN", O: "CO",
};

export function adapterFit(plug: string, sockets: readonly string[]) {
  if (!plugTypes.includes(plug) || !sockets.length || sockets.some(type => !plugTypes.includes(type))) return null;
  const matching = sockets.filter(type => accepted[type].includes(plug));
  if (!matching.length) return { kind: "adapter", matching } as const;
  const check = matching.length !== sockets.length || matching.some(type =>
    type === "L" || type === "N" || (type !== plug && (plug === "E" || plug === "F")));
  return { kind: check ? "check" : "match", matching } as const;
}

export function currencySample(code: string, locale: string) {
  if (!/^[A-Z]{3}$/.test(code)) return null;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).format(1234.5);
  } catch {
    return null;
  }
}
