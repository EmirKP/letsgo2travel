import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";

const require = createRequire(import.meta.url);
function load(file, mocks = {}) {
  const loaded = { exports: {} };
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${js}\n})`, {
    URL, URLSearchParams, process: { env: {} },
  })(id => {
    if (id in mocks) return mocks[id];
    if (id.endsWith(".css")) return { default: new Proxy({}, { get: (_, key) => key }) };
    if (id === "next/link") return { default: "a" };
    if (id === "next/image") return { default: ({ src, alt, loading }) => createElement("img", { src, alt, loading }) };
    if (["react", "react/jsx-runtime", "lucide-react"].includes(id)) return require(id);
    throw Error(`Missing local fixture for ${id}`);
  }, loaded, loaded.exports);
  return loaded.exports;
}

const base = {
  "@/lib/travelOffers": load("lib/travelOffers.ts"),
  "@/lib/affiliate": load("lib/affiliate.ts"),
};
// Render the actual server-provided content with an open local preference.
// The second fixture uses the real client boundary's SSR snapshot.
function fixture({ open = true, settings = {} } = {}) {
  const frame = open ? { default: ({ label, children }) => createElement("aside", { "aria-label": label }, children) }
    : load("app/components/TravelOfferFrame.tsx", base);
  const offer = load("app/components/TravelOffer.tsx", {
    ...base, "./TravelOfferFrame": frame, "@/lib/affiliate": { siteSettings: settings },
  });
  const service = load("app/components/TravelServiceGuide.tsx", { "./TravelOffer": offer });
  return {
    "@/app/components/TravelOffer": offer, "./TravelOffer": offer,
    "./components/TravelOffer": offer, "@/app/components/TravelServiceGuide": service,
  };
}
function checkAds(html, expected) {
  const links = html.match(/<a [^>]*target="_blank"[^>]*>/g) ?? [];
  assert.equal(links.length, expected);
  for (const link of links) {
    assert.match(link, /rel="sponsored nofollow noopener noreferrer"/);
    assert.match(link, /referrerPolicy="no-referrer"/);
    assert.match(link, /href="https:\/\/www\.(booking|airalo|getyourguide)\.com\//);
  }
  assert.equal(html.match(/aria-label="Reklam · /g)?.length ?? 0, expected);
  assert.equal(html.match(/Bu reklam hakkında<\/summary>/g)?.length ?? 0, expected);
  assert.equal(html.match(/yeni sekmede açılır<\/span>/g)?.length ?? 0, expected);
  const photos = [...html.matchAll(/<img src="([^"]+)" alt="" loading="lazy"/g)];
  assert.equal(photos.length, expected);
  for (const [, src] of photos) assert.ok(src.startsWith("/") && existsSync("public" + src), src);
}

test("partner directory keeps three distinct providers available without storage or JS", () => {
  const html = render(load("app/partnerler/page.tsx", fixture({ open: false })).default());
  checkAds(html, 3);
  for (const name of ["Booking.com", "Airalo", "GetYourGuide"]) {
    assert.equal(html.split("Reklam · " + name).length, 2);
  }
  assert.doesNotMatch(html, /komisyon alabiliriz|data-user|\/go\//i);
});

test("a custom affiliate is disclosed and invalid configuration removes just that provider", () => {
  const settings = { bookingAffiliateUrl: "https://www.booking.com/?aid=42", airaloAffiliateUrl: "https://airalo.com.other.test" };
  const html = render(load("app/partnerler/page.tsx", fixture({ settings })).default());
  checkAds(html, 2);
  assert.match(html, /href="https:\/\/www.booking.com\/\?aid=42"/);
  assert.equal(html.match(/komisyon alabiliriz/g)?.length, 1);
  assert.doesNotMatch(html, /Airalo|other.test/);
});

test("home keeps route and eSIM navigation separate from the hotel ad", async () => {
  const empty = { default: () => null };
  const page = load("app/page.tsx", {
    ...fixture(), "@/lib/data": { getCountryGuides: async () => [] },
    "./components/HomeTripFinder": empty, "./components/HomeSavedBoard": empty, "./components/PwaInstallButton": empty,
  });
  const html = render(await page.default());
  checkAds(html, 1);
  assert.match(html, /Reklam · Booking.com/);
  assert.match(html, /id="home-route-link" href="\/rota-asistani"/);
  assert.match(html, /href="\/esim"/);
});

test("country guide keeps user actions local without sending destination data to an advertiser", async () => {
  const modules = fixture();
  const country = { slug: "ornek-ulke", country_name: "Örnek Ülke" };
  const html = render(load("app/components/CountryGuideCtas.tsx", modules).default({ country }));
  const dubai = render(await load("app/ulke-rehberi/bae/page.tsx", modules).default());
  for (const guide of [html, dubai]) {
    checkAds(guide, 1);
    assert.match(guide, /href="https:\/\/www.getyourguide.com\/"/);
    assert.doesNotMatch(guide, /destination=|\/go\//);
    for (const href of ["/seyahat-kokpiti", "/esim", "/oteller"]) assert.ok(guide.includes('href="' + href + '"'));
  }
  for (const path of ["/forum/ulke/ornek-ulke", "/forum/yeni?country=ornek-ulke", "/profil/dogrulamalar?country=ornek-ulke"]) {
    assert.ok(html.includes(path));
  }
});

test("service pages retain useful guides and internal navigation with ads hidden", () => {
  for (const open of [true, false]) {
    const modules = fixture({ open });
    for (const [slug, brand] of [["esim", "Airalo"], ["oteller", "Booking.com"], ["turlar", "GetYourGuide"]]) {
      const html = render(load(`app/${slug}/page.tsx`, modules).default());
      checkAds(html, open ? 1 : 0);
      assert.equal(html.includes("Reklam · " + brand), open);
      assert.equal(html.match(/<li>/g)?.length, 3);
      assert.match(html, /id="service-next-link"/);
      assert.match(html, /href="\/partnerler"/);
      assert.doesNotMatch(html, /affiliate|CTA|gelir kanalı|dönüşüm potansiyeli/i);
    }
  }
});

test("footer keeps all three guides reachable and never repeats a dismissed ad", () => {
  const html = render(load("app/components/Footer.tsx", { ...base, "./BrandLogo": { default: () => null } }).default());
  assert.match(html, /Seyahate hazırlık/);
  assert.doesNotMatch(html, /target="_blank"|sponsored|\/go\/|href="https?:|Booking|Airalo|GetYourGuide/i);
  for (const path of ["/oteller", "/esim", "/turlar"]) assert.equal(html.split('href="' + path + '"').length, 2);
});

test("cockpit keeps configured service URLs independent of the trip and clearly labels the directory fallback", () => {
  const empty = { default: () => null };
  const cockpit = load("app/components/cockpit/Cockpit.tsx", {
    "@/lib/zoned-time": {}, "./CockpitJourney": empty, "./CockpitTripSettings": empty,
    "@/lib/cockpit/destinationInfo": { getDestinationInfo: () => ({ plugTypes: [], emergency: {} }) },
  }).default;
  const trips = [{
    id: "local-trip", userId: "local-traveller", destinationCode: "FR", destinationCity: "Paris",
    startDate: "2032-02-04", endDate: "2032-02-08", flightPnr: "LOCAL42", checklistItems: [],
  }];
  const airaloUrl = "https://www.airalo.com/?ref=fixture";
  const transferUrl = "https://transfer.example.test/?ref=fixture";
  const direct = render(createElement(cockpit, { trips, airaloUrl, transferUrl }));
  const fallback = render(createElement(cockpit, { trips, airaloUrl: "#", transferUrl: "" }));
  for (const html of [direct, fallback]) {
    const anchors = html.match(/<a [^>]*target="_blank"[^>]*>/g);
    assert.equal(anchors.length, 2);
    for (const anchor of anchors) {
      assert.match(anchor, /rel="sponsored nofollow noopener noreferrer" referrerPolicy="no-referrer"/);
      assert.doesNotMatch(anchor, /local-trip|local-traveller|Paris|LOCAL42/);
    }
    assert.equal(html.match(/reklam · /gi)?.length, 2);
  }
  assert.ok(direct.includes('href="' + airaloUrl + '"'));
  assert.ok(direct.includes('href="' + transferUrl + '"'));
  assert.equal(direct.match(/komisyon alabiliriz/g)?.length, 2);
  assert.equal(fallback.match(/href="\/partnerler"/g)?.length, 2);
  assert.equal(fallback.match(/Partner listesi yeni sekmede açılır/g)?.length, 2);
  assert.doesNotMatch(fallback, /komisyon alabiliriz/);
  for (const unsafe of ["//transfer.example.test", "http://transfer.example.test", "https://user@transfer.example.test", "invalid", "https://"]) {
    const html = render(createElement(cockpit, { trips, airaloUrl: unsafe, transferUrl: unsafe }));
    assert.equal(html.match(/href="\/partnerler"/g)?.length ?? 0, 2, unsafe);
  }
  const internal = render(createElement(cockpit, { trips, airaloUrl: "/esim", transferUrl: "/turlar" }));
  assert.match(internal, /href="\/esim"/);
  assert.match(internal, /href="\/turlar"/);
  assert.doesNotMatch(internal, /komisyon alabiliriz/);
});
