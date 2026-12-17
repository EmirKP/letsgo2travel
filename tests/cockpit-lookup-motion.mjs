import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const code = ts.transpileModule(readFileSync("mobile/src/components/CockpitFlightLookup.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

// Exercise the real input, request and focus handlers without contacting an airline.
async function lookup() {
  const slots = [], requests = [], nodes = new Map(), doc = {}, exports = {};
  let cursor, effects, view;
  const tick = () => new Promise(done => setImmediate(done));
  const jsx = (type, props) => ({ type, props });
  const flatten = n => Array.isArray(n) ? n.flatMap(flatten) : n?.props ? [n, ...flatten(n.props.children)] : [];
  const get = key => view.find(n => n.props.className === key || n.type === key)?.props;
  const element = key => {
    if (!nodes.has(key)) nodes.set(key, {
      key, focus() { doc.activeElement = this; }, scrollIntoView(options) { this.block = options.block; },
      closest: selector => selector === ".form-grid" ? { querySelector: () => element("date") } : null,
      contains: e => e === element(key), getBoundingClientRect: () => ({ left: 0, top: 120, height: 44, width: 160 }),
      querySelector: () => element(get("flight-lookup-result") ? "flight-lookup-result" : "flight-lookup-message"),
    });
    return nodes.get(key);
  };
  doc.elementFromPoint = () => element("primary-wide");
  doc.addEventListener = doc.removeEventListener = () => {};
  function effect(fn, deps) {
    const i = cursor++, old = slots[i];
    if (!old || deps.some((v, k) => !Object.is(old.deps[k], v))) {
      effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    }
  }
  const modules = {
    react: {
      useRef: current => slots[cursor++] ??= { current }, useEffect: effect, useLayoutEffect: effect,
      useState(initial) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
        return [slots[i], next => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "../lib/config": { config: { apiBaseUrl: "https://test.invalid" } },
    "../lib/i18n": { useI18n: () => ({ locale: "en", copy: (_, en) => en }) },
    "../lib/cockpitForm": { normalizeFlightNumber: n => n.toUpperCase() },
    "../lib/dates": { localIsoDate: () => "" },
    "../lib/localeFormatting": { formatCalendarDate: d => d },
    "../lib/flightSelection": { parseFlightSelection: v => v, activeFlightExpiry: () => true },
    "./DateTimeField": { DateTimeField: "date" },
  };
  const fetch = (_url, options) => new Promise(resolve => {
    requests.push({ ...options, reply: data => resolve({ ok: true, json: async () => ({ protocol: 3, ...data }) }) });
  });
  vm.runInNewContext(code, {
    exports, require: id => modules[id] || {}, document: doc, AbortController, fetch,
    window: { innerHeight: 568, getComputedStyle: () => ({ scrollMarginTop: "92px", scrollMarginBottom: "96px" }) },
    setTimeout: () => 0, clearTimeout() {},
  });
  const props = {
    accessToken: "fixture", flightNumber: "", date: "2026-12-18",
    onManual: () => { props.manual = true; }, onExpand: () => { props.manual = false; },
    onQueryChange(flightNumber, date) { Object.assign(props, { flightNumber, date }); },
  };
  function render(changes) {
    Object.assign(props, changes);
    cursor = 0; effects = [];
    const compact = Boolean(props.manual && props.flightNumber && props.date);
    view = flatten(exports.CockpitFlightLookup({ ...props, compact }));
    for (const { type, props: n } of view) if (n.ref) n.ref.current = element(n.className || type);
    for (const commit of effects) commit();
  }
  render();
  requests[0].reply({ available: true, mode: "commercial" });
  await tick(); render();
  return { render, get, requests, doc, element, tick };
}

test("A preselected departure date never collapses manual entry on the first letter", async () => {
  const { get, render, doc, requests } = await lookup();
  get("flight-manual-button").onClick(); render();
  for (const value of ["t", "tk", "tk1", "tk1979"]) {
    get("input").onChange({ target: { value } }); render();
    assert.equal(get("input")?.value, value.toUpperCase());
    assert.equal(doc.activeElement.key, "input");
    assert.equal(get("primary-wide"), undefined);
  }
  get("flight-manual-button").onClick(); render();
  assert.equal(get("input").value, "TK1979");
  assert.ok(get("primary-wide"));
  assert.equal(requests.length, 1);
});

test("Enter moves to a missing date, then searches once and reveals the response", async () => {
  const { render, doc, element, get, requests, tick } = await lookup();
  render({ flightNumber: "TK1979", date: "" });
  const enter = (repeat = false) => get("input").onKeyDown({ key: "Enter", nativeEvent: {}, repeat, currentTarget: element("input"), preventDefault() {} });
  enter(); assert.equal(doc.activeElement.key, "date"); assert.equal(requests.length, 1);
  render({ date: "2026-12-18" });
  enter(); enter(true); get("primary-wide").onClick(); render();
  assert.equal(requests.length, 2);
  assert.equal(get("primary-wide")["aria-busy"], true);
  assert.equal(doc.activeElement.key, "primary-wide");
  requests[1].reply({ flights: [], reason: "not-found" }); await tick(); render();
  assert.equal(doc.activeElement.key, "flight-lookup-message");
  assert.equal(doc.activeElement.block, "nearest");
});

test("Delayed responses do not move focus after editing resumes or override manual entry", async () => {
  const { render, doc, element, get, requests, tick } = await lookup();
  render({ flightNumber: "TK1979" });
  get("primary-wide").onClick(); render();
  element("input").focus();
  requests[1].reply({ flights: [], reason: "not-found" }); await tick(); render();
  assert.equal(doc.activeElement.key, "input");
  get("primary-wide").onClick(); render();
  get("flight-manual-button").onClick(); render();
  assert.ok(requests[2].signal.aborted);
  requests[2].reply({ flights: [], reason: "not-found" }); await tick(); render();
  assert.equal(doc.activeElement.key, "button");
  assert.ok(get("cockpit-query-summary"));
  assert.equal(get("flight-lookup-message"), undefined);
});
