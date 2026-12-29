import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const engine = process.env.IMPORT_BROWSER || "chromium";
const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "https://ticket-test.invalid/";
const labels = {
  tr: "Biletimden doldur", en: "Fill from my ticket", ro: "Completează din bilet", sq: "Plotëso nga bileta ime",
};
const lengthError = {tr:"Metin çok uzun", en:"This text is too long", ro:"Textul este prea lung", sq:"Teksti është shumë i gjatë"};
const checkLabel = {tr:"Kontrol et", en:"Check", ro:"Verifică", sq:"Kontrollo"};
const simple = "Flight: XX183\nFrom: SFO\nTo: LAX\nDeparture: 13 May 2027 9:35 PM\nPNR: TEST42";
const roundTrip = "PNR: TEST42\nFlight: XX183\nFrom: San Francisco (SFO)  To: Los Angeles (LAX)\n" +
  "Departure: 2027-05-13T09:35-07:00\nArrival: 2027-05-13T11:10-07:00\n" +
  "Flight: XX184\nFrom: Los Angeles (LAX)  To: San Francisco (SFO)\n" +
  "Kalkış: 15 Mayıs 2027 1:45 ÖS\nVarış: 15 Mayıs 2027 3:20 ÖS";

test("ticket review in an offline browser", async t => {
  const { outputFiles } = await build({
    bundle: true, write: false, outdir: "out", jsx: "automatic", target: "es2022",
    loader: { ".png":"dataurl", ".webp":"dataurl", ".svg":"dataurl", ".woff2":"dataurl" },
    define: { __L2T_CONFIG__: JSON.stringify({apiBaseUrl:origin}) },
    stdin: { resolveDir: resolve("mobile"), loader: "tsx", contents: `
      import {createRoot} from "react-dom/client";
      import {I18nProvider} from "./src/lib/i18n";
      import {CockpitTicketImport} from "./src/components/CockpitTicketImport";
      import "./src/index.css";
      import "./src/App.css";
      import "./src/editorial.css";
      import "./src/reference-theme.css";
      import "./src/shared-shell.css";
      import "./src/screens/cockpit-journey.css";
      import "./src/dark-theme.css";
      const root = createRoot(document.querySelector("#root"));
      window.calls = [];
      const receive = fields => new Promise((resolve,reject) => {
        window.calls.push(fields);
        window.finish = resolve;
        window.fail = () => reject(new Error("synthetic"));
      });
      window.draw = (disabled = false, owner = "a") => root.render(<I18nProvider>
        <div className="app-shell shared-shell editorial-app">
          <CockpitTicketImport key={owner} disabled={disabled} onConfirm={receive}/>
        </div>
      </I18nProvider>);
      window.draw();
    ` },
  });
  const browser = await engines[engine].launch();
  t.after(() => browser.close());
  async function screen(run, locale = "tr", width = 320, theme = "dark") {
    const page = await browser.newPage({
      viewport: {width,height:width === 320 ? 640 : 830}, locale, reducedMotion:"reduce", serviceWorkers:"block",
    });
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    try {
      await page.route("**/*", route => {
        if (route.request().url() === origin) return route.fulfill({
          contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>',
        });
        errors.push("Unexpected request");
        return route.abort();
      });
      await page.goto(origin);
      await page.context().setOffline(true);
      await page.evaluate(({locale, theme}) => {
        localStorage.setItem("l2t-language-v1", locale);
        document.documentElement.dataset.theme = theme;
      }, {locale, theme});
      await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith(".css")).text});
      await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith(".js")).text});
      const opener = page.locator(".cockpit-ticket-open");
      const sheet = page.locator(".cockpit-ticket-import");
      const submit = sheet.locator("button.primary-wide");
      const code = sheet.locator('input[maxlength="8"]');
      const pnr = sheet.locator('input[maxlength="20"]');
      const input = sheet.locator("textarea");
      const preview = async sample => {
        await opener.press("Enter");
        await input.fill(sample);
        await sheet.locator("button.secondary-wide").last().press("Enter");
      };
      assert.equal(await opener.innerText(), labels[locale]);
      await run({page, opener, sheet, submit, code, pnr, input, preview});
      assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage])), /TEST42|XX183|XX184|SFO|LAX/);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }

  await t.test("an external busy state cannot silently consume a draft", () => screen(async ({ page, preview, submit, pnr }) => {
    await preview(simple);
    await pnr.fill("FIX42");
    await page.evaluate(() => window.draw(true));
    await page.waitForFunction(() => document.querySelector(".cockpit-ticket-open").disabled);
    assert.ok(await submit.isDisabled());
    await page.evaluate(() => window.draw(false));
    await page.locator(".cockpit-ticket-import button.primary-wide:enabled").waitFor();
    await submit.press("Enter");
    assert.equal(await page.evaluate(() => window.calls[0].flightPnr), "FIX42");
  }));

  await t.test("pending fields cannot diverge from the accepted snapshot or reopen twice", () => screen(async ({page, preview, submit, sheet, opener}) => {
    await preview(simple);
    await submit.press("Enter");
    await page.waitForFunction(() => window.calls.length === 1);
    assert.equal(await sheet.locator("input:enabled").count(), 0);
    await page.keyboard.press("Escape");
    await sheet.waitFor({state:"detached"});
    assert.ok(await opener.isDisabled());
    await page.evaluate(() => window.finish());
    await page.locator(".cockpit-ticket-open:enabled").waitFor();
    await opener.press("Enter");
    assert.equal(await sheet.locator("textarea").inputValue(), "");
    assert.equal(await page.evaluate(() => window.calls.length), 1);
  }));

  await t.test("a declined import stays visible and retry uses the edited fields once", () => screen(async ({page, preview, submit, sheet, pnr}) => {
    await preview(simple);
    await submit.press("Enter");
    await page.evaluate(() => window.fail());
    const alert = sheet.locator('[role="alert"]');
    await alert.waitFor();
    assert.ok(await alert.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    }));
    assert.equal(await pnr.inputValue(), "TEST42");
    await pnr.fill("FIX42");
    await submit.evaluate(btn => {btn.click(); btn.click();});
    await page.waitForFunction(() => window.calls.length >= 2);
    await page.evaluate(() => window.finish());
    await sheet.waitFor({state:"detached"});
    assert.deepEqual(await page.evaluate(() => window.calls.map(x=>x.flightPnr)), ["TEST42", "FIX42"]);
  }));

  await t.test("a different owner cannot see a pending review or a late error", () => screen(async ({page, preview, submit, sheet, opener, input}) => {
    await preview(simple);
    await submit.press("Enter");
    await page.evaluate(() => window.draw(false,"b"));
    await sheet.waitFor({state:"detached"});
    await opener.press("Enter");
    await page.evaluate(() => window.fail());
    assert.equal(await input.inputValue(), "");
    assert.equal(await sheet.locator('[role="alert"]').count(), 0);
  }));

  await t.test("overlong insertions cannot become a shorter valid-looking reservation code", () => screen(async ({page, opener, input, sheet, pnr}) => {
    await opener.press("Enter");
    await input.fill("Flight: XX183\n");
    await input.press("End");
    const oversize = " ".repeat(23977) + "\nPNR: TEST42";
    await page.keyboard.insertText(oversize);
    const draft = await input.inputValue();
    assert.equal(draft.length, "Flight: XX183\n".length, "ignore the full insertion rather than keeping a partial code ending in "+draft.slice(-10));
    assert.equal(draft, "Flight: XX183\n");
    assert.match(await sheet.getByRole("alert").innerText(), /24[,.]?000/);
    assert.ok(await sheet.locator("button.secondary-wide").last().isDisabled());
    await input.fill(" ".repeat(23988)+"\nPNR: TEST42");
    assert.equal((await input.inputValue()).length, 24000);
    assert.equal(await sheet.getByRole("alert").count(),0);
    await sheet.locator("button.secondary-wide").last().press("Enter");
    assert.equal(await pnr.inputValue(), "TEST42");
    assert.equal(await page.evaluate(()=>window.calls.length),0);
  }));

  for (const locale of Object.keys(labels)) for (const [width, theme] of [[320,"dark"],[390,"light"],[430,"dark"]]) {
    await t.test(locale + " " + width + " " + theme + " · keyboard leg selection, correction, retry and cancellation",
      () => screen(async ({page, opener, sheet, preview, submit, code, pnr, input}) => {
        const layout = async () => {
          const overflow = await page.locator(".sheet-body").evaluate(el=>el.scrollWidth-el.clientWidth);
          assert.ok(overflow<=1,"ticket horizontal overflow "+overflow);
        };
        await preview(roundTrip);
        const choices = sheet.locator(".ticket-leg-choice");
        await choices.last().waitFor();
        assert.equal(await choices.count(),2);
        assert.match(await choices.first().innerText(), /SFO → LAX/);
        assert.doesNotMatch(await sheet.innerText(), /TEST42/);
        await layout();
        await choices.first().press("Enter");
        assert.equal(await code.inputValue(), "XX183");
        assert.deepEqual(await sheet.locator('input[type="time"]').evaluateAll(items=>items.map(i=>i.value)), ["09:35","11:10"]);
        await pnr.fill("CHANGED");
        await sheet.locator("button.secondary-wide").press("Enter");
        await choices.last().press("Enter");
        assert.equal(await code.inputValue(), "XX184");
        assert.equal(await pnr.inputValue(), "TEST42");
        await layout();
        if (process.env.TICKET_EVIDENCE && (width===320 || locale==="tr" && width===390)) {
          await page.screenshot({animations:"disabled", path:resolve(process.env.TICKET_EVIDENCE,engine+"-"+locale+"-"+theme+".png")});
        }
        assert.equal(await page.evaluate(()=>window.calls.length),0);
        await submit.press("Enter");
        assert.deepEqual(await page.evaluate(()=>window.calls), [{
          flightNumber:"XX184", flightPnr:"TEST42", originIata:"LAX", destinationIata:"SFO",
          departureDate:"2027-05-15", departureTime:"13:45", arrivalDate:"2027-05-15", arrivalTime:"15:20",
        }]);
        await page.evaluate(()=>window.finish());
        await sheet.waitFor({state:"detached"});
        await page.waitForFunction(()=>document.activeElement.matches(".cockpit-ticket-open"));
        await opener.press("Enter");
        assert.equal(await input.inputValue(), "");
        await page.waitForFunction(()=>document.activeElement.matches(".sheet-header button"));
        await page.keyboard.press("Shift+Tab");
        assert.ok(await input.evaluate(el=>el===document.activeElement));
        await page.keyboard.insertText("x".repeat(24003));
        assert.equal(await input.inputValue(), "");
        assert.ok((await sheet.getByRole("alert").innerText()).startsWith(lengthError[locale]));
        await layout();
        await input.fill("From: New York\nTo: London\nDeparture: 13 May 2027 22:15 UTC");
        await sheet.locator("button.secondary-wide").last().press("Enter");
        assert.equal(await sheet.locator("label").filter({hasText:checkLabel[locale]}).count(), 4);
        assert.ok(await submit.isDisabled());
        await layout();
        await page.keyboard.press("Escape");
        await sheet.waitFor({state:"detached"});
        await opener.press("Enter");
        await input.fill(simple);
        await page.keyboard.press("Escape");
        await sheet.waitFor({state:"detached"});
        assert.equal(await page.evaluate(()=>window.calls.length),1);
      }, locale, width, theme));
  }
});
