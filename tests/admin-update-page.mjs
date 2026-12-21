// Run with PLAYWRIGHT_MODULE set to a local Playwright installation if necessary.
// Bundle only the client form. All network requests are intercepted, including the batch API.
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "https://updates.invalid";
const previewId = "21e74266-0123-44fe-8967-222b602afd19";
const target = { platform: "ios", version: "1.4.5" };
const messages = Object.fromEntries(["tr", "en", "sq", "ro"].map(lang => [
  lang, { title: "LetsGo2Travel 1.4.5", body: `Test message (${lang})` },
]));
const base = { ...target, previewId, configured: true, eligible: 21,
  accepted: 0, failed: 0, pending: 0, remaining: 21, messages };

test("Admin update announcements with isolated, synthetic responses", async t => {
  const { outputFiles } = await build({
    bundle: true, write: false, outdir: "out", jsx: "automatic",
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Form from "./app/admin/guncelleme-duyurulari/UpdateForm";
      import styles from "./app/admin/guncelleme-duyurulari/updates.module.css";
      createRoot(document.body).render(<section className={styles.page}><Form /></section>);
    ` },
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  await page.clock.install();
  page.setDefaultTimeout(5000);
  const calls = [], errors = [];
  let reply = () => ({ json: base });
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.url() === origin + "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="tr"><body></body></html>' });
    if (req.url() !== origin + "/api/admin/update-notifications" || req.method() !== "POST" ||
        req.headers().origin !== origin || req.headers()["content-type"] !== "application/json") {
      errors.push("Unexpected request");
      return route.abort();
    }
    calls.push(req.postDataJSON());
    return route.fulfill(await reply());
  });
  await page.goto(origin);
  for (const path of ["app/styles/tokens.css", "app/styles/foundation.css", "app/styles/reference.css"]) {
    await page.addStyleTag({ path });
  }
  await page.addStyleTag({ content: outputFiles.find(file => file.path.endsWith(".css")).text });
  await page.addScriptTag({ content: outputFiles.find(file => file.path.endsWith(".js")).text });
  const version = page.getByRole("textbox");
  const preview = page.getByRole("button", { name: /önizle/i });
  const checkbox = page.getByRole("checkbox");
  const send = page.getByRole("button", { name: "Duyuruyu gönder" });

  await t.test("Invalid input blocks preview and switching platform discards the confirmed preview", async () => {
    for (const bad of ["1.05.0", "1.4", "1.4.5-beta", "12A.1.2"]) {
      await version.fill(bad);
      assert.equal(await preview.isDisabled(), true);
    }
    await version.fill(target.version);
    await preview.click();
    assert.equal(await send.isDisabled(), true);
    assert.deepEqual(calls, [{ action: "preview", ...target }]);
    assert.equal(await page.locator("li span[lang]").count(), 4);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await checkbox.check();
    assert.equal(await send.isEnabled(), true);
    await page.getByRole("combobox").selectOption("android");
    assert.equal(await send.count(), 0);
    reply = () => ({ json: { ...base, platform: "android", configured: false } });
    await preview.click();
    await page.getByText(/sunucuda etkin değil/).waitFor();
    assert.equal(await checkbox.count(), 0);
    await page.getByRole("combobox").selectOption("ios");
    reply = () => ({ json: { ...base, remaining: 0, accepted: 21 } });
    await preview.click();
    await page.getByText(/bekleyen cihaz yok/).waitFor();
    assert.equal(await send.count(), 0);
  });

  await t.test("Interrupted delivery stops between batches, with no silent resume", async () => {
    reply = () => ({ json: base });
    await preview.click();
    await checkbox.check();
    const task = Promise.withResolvers();
    reply = () => task.promise;
    await send.click();
    assert.equal(await version.isDisabled(), true);
    await page.getByRole("button", { name: /sonra durdur/ }).click();
    task.resolve({ json: { ...base, accepted: 10, remaining: 11 } });
    await page.getByText(/Gönderim durduruldu/).waitFor();
    assert.equal(await send.count(), 0);
    assert.deepEqual(calls.filter(call => call.action === "send"), [{ ...target, action: "send", confirm: true, previewId }]);
  });

  await t.test("Expired, inconsistent or stalled responses always require a fresh preview", async () => {
    for (const failure of [
      { status: 409, json: { error: "Süre doldu." } },
      { json: { ...base, platform: "android", accepted: 11, remaining: 10 } },
      { json: base },
    ]) {
      reply = () => ({ json: base });
      await preview.click();
      assert.equal(await send.isDisabled(), true);
      await checkbox.check();
      const count = calls.length;
      reply = () => failure;
      await send.click();
      await page.getByRole("alert").waitFor();
      assert.equal(await send.count(), 0);
      assert.equal(calls.length, count + 1);
    }
  });

  await t.test("An idle confirmed preview expires without contacting the server", async () => {
    reply = () => ({ json: base });
    await preview.click();
    await checkbox.check();
    const count = calls.length;
    await page.clock.fastForward(15 * 60 * 1000);
    await page.getByText(/Önizlemenin süresi doldu/).waitFor();
    assert.equal(await send.count(), 0);
    assert.equal(calls.length, count);
  });

  await t.test("Every group uses one confirmed preview and ends when no devices remain", async () => {
    const results = [base, { ...base, accepted: 10, remaining: 11 },
      { ...base, accepted: 19, pending: 1, remaining: 1 },
      { ...base, accepted: 19, pending: 1, failed: 1, remaining: 0 }];
    reply = () => ({ json: results.shift() });
    await preview.click();
    await checkbox.check();
    await send.click();
    await page.getByText(/Gönderim tamamlandı/).waitFor();
    assert.deepEqual(calls.slice(-3), Array(3).fill({ ...target, action: "send", confirm: true, previewId }));
    assert.deepEqual(await page.locator("dd").allTextContents(), ["0", "19", "1", "1"]);
    assert.equal(await send.count(), 0);
    assert.deepEqual(errors, []);
  });

  await t.test("Scheduling needs fresh confirmation, cannot send immediately and can be cancelled after a new preview", async () => {
    const start = calls.length;
    reply = () => ({json:{...base,canSchedule:true,schedules:[]}});
    await preview.click();
    await checkbox.check();
    await page.getByRole("button",{name:"Gönderim saati seç"}).click();
    assert.equal(await send.count(),0);
    assert.equal(await checkbox.isChecked(),false);
    assert.equal(await checkbox.isDisabled(),true);
    const time = page.locator("input[type=datetime-local]");
    const plan = page.getByRole("button",{name:"Duyuruyu planla"});
    await time.fill("2020-01-01T00:00");
    await checkbox.check();
    await plan.click();
    await page.getByRole("alert").filter({hasText:/yedi gün/}).waitFor();
    assert.equal(calls.length,start+1);
    const later = await page.evaluate(() => {
      const d = new Date(Date.now()+3600000);
      d.setSeconds(0,0);
      return {local:new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16),sendAt:d.toISOString()};
    });
    await checkbox.check();
    await time.fill(later.local);
    assert.equal(await plan.isDisabled(),true);
    await checkbox.check();
    const job = {...target,id:previewId,sendAt:later.sendAt,state:"queued"};
    reply = () => ({json:job});
    await plan.click();
    await page.getByText(/Duyuru planlandı/).waitFor();
    assert.deepEqual(calls.at(-1),{action:"schedule",...target,sendAt:later.sendAt,previewId,confirm:true});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    reply = () => ({json:{...base,canSchedule:true,schedules:[job]}});
    await preview.click();
    await page.getByText(/önce planı iptal et/).waitFor();
    assert.equal(await send.count(),0);
    reply = () => ({json:{cancelled:previewId}});
    await page.getByRole("button",{name:/planını iptal et/}).click();
    await page.getByText(/Plan iptal edildi/).waitFor();
    assert.deepEqual(calls.at(-1),{action:"cancel",...target,scheduleId:previewId});
    assert.equal(await page.getByText("Planlı duyurular").count(),0);
    assert.deepEqual(calls.slice(start).map(call => call.action), ["preview","schedule","preview","cancel"]);
    assert.deepEqual(errors,[]);
  });
});
