import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const require = createRequire(import.meta.url);
const localeFormatting = realLocaleModule('../lib/localeFormatting');
const places = ['Paris', 'İstanbul', 'San Cristóbal de La Laguna', 'Roma', 'Madrid'];
const syntheticStamps = places.map((city, i) => ({city, key: String(i), date:'2026-07-30'}));
const explorerCollection = {};
vm.runInNewContext(ts.transpileModule(readFileSync('mobile/src/lib/explorerCollection.ts','utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText, { exports: explorerCollection, require: () => ({}) });

function component(name, locale) {
  const i18n = {
    locale, dateLocale: { tr:'tr-TR', en:'en-GB', ro:'ro-RO', sq:'sq-AL' }[locale],
    copy: (tr,en,sq) => ({tr,en,sq})[locale], countryName: (_,fallback) => fallback,
  };
  const dependencies = {
    react: require('react'), 'react/jsx-runtime': require('react/jsx-runtime'),
    '../lib/i18n': {useI18n: () => i18n}, '../lib/localeFormatting': localeFormatting,
    './Sheet': { Sheet: ({children})=>children }, './Icon': { Icon: ()=>null },
    './TravelDayBudget': { TravelDayBudget: ()=>null }, './CountryFlag': {CountryFlag: ()=>null},
    './ExplorerGoals': {ExplorerGoals:()=>null}, '../data/countries': {COUNTRY_LIST:[]},
    '../lib/explorerCollection': explorerCollection, './PastVisitPanel': {PastVisitPanel:()=>null},
    './StampActions': {StampActions:()=>null},
    '../lib/journeyStamps': {readJourneyStamps:()=>syntheticStamps}, '../lib/visitSeal': {readVisitSeals:()=>[]},
  };
  const {outputText} = ts.transpileModule(readFileSync('mobile/src/components/'+name+'.tsx','utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  });
  const exports={};
  vm.runInNewContext(outputText,{exports, require:id=>dependencies[id]??{}});
  return exports.default || exports[name];
}

const render = (screen, props) => renderToStaticMarkup(createElement(screen, props));
for (const [language, country, city, label] of [
  ['tr','Ülkeler','Şehirler','Sayfaya git'],
  ['en','Countries','Cities','Go to page'],
  ['sq','Shtetet','Qytetet','Shko te faqja'],
  ['ro','Țări','Orașe','Mergi la pagina'],
]) {
  test(language+' passport picker covers the real country and city page boundaries',()=>{
    const book=component('PassportBook',language);
    const html=render(book,{title:'Passport',codes:['FRA','GBR','ITA','TUR','DEU','FRA'],approved:[]});
    assert.ok(html.includes('aria-label="'+label+'"'));
    assert.equal((html.match(/<option /g)||[]).length,5);
    for (let page=1;page<=4;page++) assert.ok(html.includes((page<=2?country:city)+' · '+page+' / 4'));
    const onlyCities=render(book,{title:'Passport',codes:[],approved:[]});
    assert.ok(onlyCities.includes(city+' · 1 / 2'));
  });
  test(language+' active day retains long names and complete duration groups for short and extended trips',()=>{
    const day=component('TravelDay',language);
    const view={
      name:places[2],day:5,total:20,now:0,local:{date:'2027-06-13',time:'10:50'},walk:12,
      complete:1,stops:[{},{}],active:true,started:true,plan:{id:'example'},
      next:{place:{name:'Museo de Historia y Antropología de Tenerife'},fixedTime:'11:05',durationMinutes:45},
    };
    const html=render(day,{view,user:null});
    assert.ok(html.includes(view.name)&&html.includes(view.next.place.name));
    assert.match(html,/td-day-meter.*?width:25%/);
    assert.match(html,/td-timings.*?11:05<\/time><span>12 .*?<\/span><span>45 /);
    const short=render(day,{view:{...view,total:7,walk:0},user:null});
    assert.doesNotMatch(short,/td-day-meter|<span>0 /);
    assert.equal((short.match(/class="td-filled"/g)||[]).length,5);
  });
}
