import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const writes = [];
const jsx = (type, props) => ({ type, props });
const mocks = {
  react: { useRef: current => ({current}), useState: value => [value, () => {}], useEffect: () => {} },
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
  "../lib/i18n": { useI18n: () => ({locale:"tr",copy:tr=>tr,countryName:()=> "Belçika"}) },
  "../data/countries": { COUNTRY_LIST: [] },
  "../data/countryIso": { alpha2FromAlpha3: c => c === "BEL" ? "BE" : "" },
  "./dates": { isCalendarDate: d => d === "2026-10-25" },
  "./visitSeal": {}, "./api": {}, "./CountryFlag": {CountryFlag:"CountryFlag"}, "./visit-proof.css": {}, "./communityVisibility": {},
};
function load(path) {
  const code = ts.transpileModule(readFileSync(path,"utf8"), {
    fileName:path,
    compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},
  }).outputText;
  const output = {};
  new Function("exports","require",code)(output, id => { assert.ok(id in mocks, id); return mocks[id]; });
  return output;
}
function checkboxes(node) {
  if (Array.isArray(node)) return node.flatMap(checkboxes);
  if (!node?.props) return [];
  if (node.type==="input" && node.props.type==="checkbox") return [node.props];
  return checkboxes(node.props.children);
}
const {readProofRows} = load("mobile/src/lib/useVisitProof.ts");
const {VisitProofPanel} = load("mobile/src/components/VisitProofPanel.tsx");
const {normalizeCommunityQuestion} = load("mobile/src/lib/community.ts");
const visit = {code:"BEL",date:"2026-10-25",visible:true};
const controls = row => checkboxes(VisitProofPanel({ proof: {
  busy:false, seals:readProofRows([row]), run:async command=>{writes.push(command);},
},onAward:()=>assert.fail("No award for visibility changes") }));

test("Existing server responses preserve the forum preference and cannot enable new sharing",()=>{
  assert.deepEqual(readProofRows([visit]),[visit]);
  assert.deepEqual(controls(visit).map(box=>box.checked),[true]);
  assert.equal(writes.length,0);
  assert.throws(()=>readProofRows([{...visit,socialVisible:"true"}]),/invalid/);
});

test("Only tapping the extra consent checkbox enables a country badge on posts and comments",()=>{
  const check = controls({...visit,socialVisible:false});
  assert.deepEqual(check.map(box=>box.checked),[true,false]);
  check[1].onChange();
  controls({...visit,socialVisible:true})[1].onChange();
  assert.deepEqual(writes,[{action:"socialBadge",code:"BEL",visible:true},{action:"socialBadge",code:"BEL",visible:false}]);
});

test("An unrelated or missing country cannot acquire a badge in mobile forum summaries",()=>{
  const row={id:"id",countryCode:"BE",title:"Brugge",body:"How to get there?"};
  assert.equal(normalizeCommunityQuestion(row).visitBadge,undefined);
  assert.equal(normalizeCommunityQuestion({...row,visitBadge:"BE"}).visitBadge,"BE");
  assert.equal(normalizeCommunityQuestion({...row,visitBadge:"DE"}).visitBadge,undefined);
  assert.equal(normalizeCommunityQuestion({...row,countryCode:"ZZ",visitBadge:"ZZ"}).visitBadge,undefined);
});
