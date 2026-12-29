import { defineConfig, loadEnv, normalizePath, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveMobilePublicConfig } from "../scripts/mobile-public-config.mjs";
import { resolveMobileSourceIdentity } from "../scripts/mobile-source-identity.mjs";
import { mobileTextScaling } from "../scripts/mobile-text-scaling.mjs";

const mobileDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(mobileDir, "..");
const releaseManifest = JSON.parse(
  readFileSync(path.join(rootDir, "release-manifest.json"), "utf8"),
) as { appVersion: string; buildNumber: number; nativeBuildNumber?: number };
const commitId = resolveMobileSourceIdentity(rootDir);
const artifactIdentity = { ...releaseManifest, sourceCommit:commitId, builtAt:new Date().toISOString(), updateId:"unified-20260908" };

// Today's trip needs synchronous, offline lookups. The catalogue has thousands
// of IATA codes but only a few hundred different IANA names. Bundle each name
// once, then reconstruct the same lookup from fixed-width three-letter codes.
function mobileAirportZones(): Plugin {
  const lookup = normalizePath(path.join(rootDir, "lib/airport-time-zones.ts"));
  const source = path.join(rootDir, "lib/airport-time-zone-data.json");
  const packed = "\0letsgo2travel:airport-zones";
  return {
    name: "letsgo2travel-airport-zones",
    enforce: "pre",
    apply: "build",
    resolveId(id, importer) {
      if (id === "./airport-time-zone-data.json" && importer && normalizePath(importer) === lookup) return packed;
    },
    load(id) {
      if (id !== packed) return;
      this.addWatchFile(source);
      const entries: Record<string, string> = JSON.parse(readFileSync(source, "utf8"));
      const groups = new Map<string, string>();
      for (const [code, zone] of Object.entries(entries)) {
        if (!/^[A-Z]{3}$/.test(code) || typeof zone !== "string" || !zone) this.error("Invalid airport zone entry");
        groups.set(zone, (groups.get(zone) ?? "") + code);
      }
      return `const zones = Object.create(null);
        for (const [zone, codes] of ${JSON.stringify([...groups])}) {
          for (let i = 0; i < codes.length; i += 3) zones[codes.slice(i, i+3)] = zone;
        }
        export default zones;`;
    },
  };
}

// Today's budget is on Home. Only its ISO currency codes need to be there.
// Keep the full guide data lazy for every other consumer of this same file.
function mobileDayCurrencies(): Plugin {
  const lookup = normalizePath(path.join(mobileDir, "src/data/dayCurrencies.ts"));
  const source = path.join(rootDir, "lib/travel-assistant/world-country-core.json");
  const packed = "\0letsgo2travel:day-currencies";
  return {
    name: "letsgo2travel-day-currencies",
    enforce: "pre",
    apply: "build",
    resolveId(id, importer) {
      if (id.endsWith("/world-country-core.json") && importer && normalizePath(importer) === lookup) return packed;
    },
    load(id) {
      if (id !== packed) return;
      this.addWatchFile(source);
      type Row = { currency: { primaryCode: string | null; codes: string[] } };
      const rows: Record<string, Row> = JSON.parse(readFileSync(source, "utf8")).countries;
      const entries = Object.entries(rows).map(([country, { currency }]) => [country, currency.primaryCode, currency.codes]);
      return `export const countries = Object.fromEntries(${JSON.stringify(entries)}
        .map(([country, primaryCode, codes]) => [country, {currency: {primaryCode, codes}}]));`;
    },
  };
}

// The widest logo is 360 CSS pixels. One half-size PNG covers even a 3x
// device while keeping the full-resolution brand source available elsewhere.
function mobileBrand(): Plugin {
  const source = normalizePath(path.join(mobileDir, "src/assets/brand/letsgo2travel-20260910.png"));
  const name = "letsgo2travel-mobile.png";
  return {
    name: "letsgo2travel-mobile-brand",
    enforce: "pre",
    apply: "build",
    async load(id) {
      if (id !== source) return;
      const { default: sharp } = await import("sharp");
      const png = await sharp(source).resize({ width: 1086, withoutEnlargement: true }).png().toBuffer();
      const emitted = this.emitFile({ type: "asset", name, source: png });
      return `export default import.meta.ROLLUP_FILE_URL_${emitted};`;
    },
    transformIndexHtml(_html, context) {
      if (!context.bundle) return;
      const logo = Object.values(context.bundle).find(item =>
        item.type === "asset" && item.names.includes(name));
      if (logo) return [{ tag: "link", attrs: { rel: "preload", as: "image", href: "./" + logo.fileName }, injectTo: "head-prepend" }];
    },
  };
}

function mapsDevApiOrigin(value: string | undefined, settingName = "L2T_MAPS_DEV_API_URL") {
  const raw = value?.trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      && url.origin === raw) return url.origin;
  } catch { /* Report the setting name only; never echo environment values. */ }
  throw new Error(`${settingName} must be a canonical HTTP loopback origin.`);
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, rootDir, "");
  const publicConfig = resolveMobilePublicConfig(env, { production: command === "build" });
  const mapsDevApiUrl = command === "serve" ? mapsDevApiOrigin(env.L2T_MAPS_DEV_API_URL) : "";
  const eventsDevApiUrl = command === "serve" ? mapsDevApiOrigin(env.L2T_EVENTS_DEV_API_URL, "L2T_EVENTS_DEV_API_URL") : "";
  const eventCommunityDevApiUrl = command === "serve" ? mapsDevApiOrigin(env.L2T_EVENT_COMMUNITY_DEV_API_URL || env.L2T_MAPS_DEV_API_URL, env.L2T_EVENT_COMMUNITY_DEV_API_URL ? "L2T_EVENT_COMMUNITY_DEV_API_URL" : "L2T_MAPS_DEV_API_URL") : "";
  // Only the public-data assistant endpoints can use a separate test host.
  // Browser development keeps them same-origin through this dedicated proxy.
  const travelProxyPrefix = "/__travel-assistant";

  return {
    base: "./",
    envDir: rootDir,
    // VITE_ names are not automatically public. __L2T_CONFIG__ below is the
    // sole allowlist; Vite's built-in MODE/DEV/PROD values remain available.
    envPrefix: [],
    css: { postcss: { plugins: [mobileTextScaling()] } },
    plugins: [
      mobileBrand(),
      mobileAirportZones(),
      mobileDayCurrencies(),
      react(),
      {
        name: "letsgo2travel-release-manifest",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "release.json",
            source: `${JSON.stringify(artifactIdentity)}\n`,
          });
        },
      },
    ],
    define: {
      // Only this internal workflow bundles the isolated itinerary examples.
      __TRIP_REHEARSAL__: JSON.stringify(process.env.L2T_TRIP_REHEARSAL === "testflight"),
      __L2T_CONFIG__: JSON.stringify({
        ...publicConfig,
        apiBaseUrl: command === "serve" ? "" : publicConfig.apiBaseUrl,
        travelAssistantApiBaseUrl: command === "serve"
          ? (publicConfig.travelAssistantApiBaseUrl ? travelProxyPrefix : "")
          : publicConfig.travelAssistantApiBaseUrl,
        appVersion: releaseManifest.appVersion,
        buildNumber: String(releaseManifest.nativeBuildNumber || releaseManifest.buildNumber),
        sourceCommit: commitId,
        updateId: artifactIdentity.updateId,
      }),
    },
    build: {
      target: "es2022",
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: false,
      cssCodeSplit: true,
    },
    server: {
      host: "0.0.0.0",
      allowedHosts: ["terminal.local"],
      port: 5173,
      proxy: {
        // Exact development-only routes use the local development server.
        // Existing assistant tools and account APIs retain their configured hosts.
        ...(eventCommunityDevApiUrl ? {
          "^/api/event-community(?:\\?|$)": {
            target: eventCommunityDevApiUrl,
            changeOrigin: true,
          },
        } : {}),
        // Local map testing must not replace the configured live event source.
        // Opt into a local Events handler separately when testing that source.
        ...(eventsDevApiUrl ? {
          "^/api/events(?:\\?|$)": {
            target: eventsDevApiUrl,
            changeOrigin: true,
          },
        } : {}),
        ...(mapsDevApiUrl ? {
          "^/api/maps/(?:resource|places|directions|search)(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/country-community/social(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/maps/token(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/travel-assistant/journey-route(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/travel-assistant/discover(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/travel-assistant/journey-plan(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/travel-assistant/journey-photos(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
          "^/api/travel-assistant/journey-search(?:\\?|$)": {
            target: mapsDevApiUrl,
            changeOrigin: true,
          },
        } : {}),
        ...(publicConfig.travelAssistantApiBaseUrl ? {
          [travelProxyPrefix]: {
            target: publicConfig.travelAssistantApiBaseUrl,
            changeOrigin: true,
            secure: true,
            rewrite: (requestPath: string) => requestPath.replace(/^\/__travel-assistant/, ""),
          },
        } : {}),
        "/api": {
          target: publicConfig.apiBaseUrl,
          changeOrigin: true,
          secure: true,
        },
      },
    },
  };
});
