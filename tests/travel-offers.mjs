import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {runInNewContext} from "node:vm";
import ts from "typescript";
import {resolveMobilePublicConfig} from "../scripts/mobile-public-config.mjs";

const js=ts.transpileModule(readFileSync("lib/travelOffers.ts","utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;

function fixture(){
  const saved=new Map();
  let now=1_800_000_000_000;
  const scope={exports:{},URL,Date:{now:()=>now},localStorage:{
    getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value),
  }};
  runInNewContext(js,scope);
  return {...scope.exports,saved,advance:ms=>now+=ms,block:()=>{delete scope.localStorage;}};
}
const choices={
  "mobile-home":"www.airalo.com","mobile-city":"www.getyourguide.com",
  "web-home":"www.booking.com","web-country":"www.getyourguide.com",
  "web-partners-booking":"www.booking.com","web-partners-airalo":"www.airalo.com",
  "web-partners-getyourguide":"www.getyourguide.com",
};

test("Only fixed page context chooses an offer. Reading it stores nothing in any language",()=>{
  const {getTravelOffer,saved}=fixture();
  for(const [page,host] of Object.entries(choices)){
    for(const [locale,label] of Object.entries({tr:"Reklam",en:"Ad",sq:"Reklamë",ro:"Reclamă"})){
      const offer=getTravelOffer(page,locale);
      assert.equal(offer.label,label);
      assert.equal(new URL(offer.href).hostname,host);
      assert.equal(new URL(offer.href).search,"");
      assert.equal(offer.id,page);
      for(const field of ["headline","description","cta","brand","infoLabel","disclosure","closeLabel"])assert.ok(offer[field].trim());
      assert.match(offer.closeLabel,/7/);
    }
  }
  assert.equal(saved.size,0);
  for(const id of ["map","trip","visa","login","constructor","__proto__",""])assert.equal(getTravelOffer(id,"tr"),null);
  assert.equal(getTravelOffer("web-home","xx"),null);
});
test("Only the declared provider's HTTPS storefront can appear. A mismatched or disabled setting leaves no offer",()=>{
  const {getTravelOffer}=fixture();
  for(const value of ["","off","https://foreign.example","https://www.airalo.com/","https://booking.com:8411/",
      "https://booking.com/path?redirect=https%3A%2F%2Fexample.invalid","https://www.booking.com/#private",
      "https://www.booking.com/?email=private","https://me@booking.com/","http://booking.com/","invalid",null,false,
      "https://booking.com/?aid=1&aid=2","https://booking.com/?ref=a%40b.com",
      "https://booking.com/?other=abc","https://booking.com/personal%40mail.invalid"]){
    assert.equal(getTravelOffer("web-home","tr",{bookingAffiliateUrl:value}),null);
  }
  const href="https://www.booking.com/index.tr.html?aid=123";
  const offer=getTravelOffer("web-home","tr",{bookingAffiliateUrl:href});
  assert.equal(offer.href,href);
  assert.match(offer.disclosure,/komisyon/);
});
test("Mobile settings are opt-in and whitelist public campaign parameters only",()=>{
  const publicConfig=env=>resolveMobilePublicConfig(env,{production:false});
  const {getTravelOffer}=fixture();
  assert.equal(publicConfig({PRIVATE_FIELD:"unused"}).travelOffers,undefined);
  const href="https://www.getyourguide.com/?partner_id=EXAMPLE&cmp=city";
  const {travelOffers}=publicConfig({VITE_AIRALO_OFFER_URL:"off",VITE_GYG_OFFER_URL:href});
  assert.equal(getTravelOffer("mobile-home","tr",travelOffers),null);
  assert.equal(getTravelOffer("mobile-city","tr",travelOffers).href,href);
  assert.match(getTravelOffer("mobile-city","en",travelOffers).disclosure,/commission/);
  for(const suffix of ["?access_token=CANARY","?ref=CANARY&ref=B","?redirect=CANARY","?email=CANARY","?cmp=CANARY%40site.com","#CANARY"]){
    assert.throws(()=>publicConfig({VITE_AIRALO_OFFER_URL:"https://www.airalo.com/"+suffix}),
      err=>err.message.includes("VITE_AIRALO_OFFER_URL")&&!err.message.includes("CANARY"));
  }
  assert.throws(()=>publicConfig({VITE_GYG_OFFER_URL:"https://airalo.com/"}),/VITE_GYG_OFFER_URL/);
});
test("Seven-day dismissal is placement specific. Invalid or blocked storage never interferes with travel tools",()=>{
  const {isOfferHidden,hideOffer,saved,advance,block}=fixture();
  assert.equal(isOfferHidden("mobile-city"),false);
  hideOffer("mobile-city");
  assert.equal(isOfferHidden("mobile-city"),true);
  assert.equal(isOfferHidden("mobile-home"),false);
  assert.equal(isOfferHidden("web-country"),false);
  hideOffer("private location");
  assert.equal(saved.size,1);
  assert.match([...saved.values()][0],/^\d+$/);
  advance(7*86400000-1);
  assert.equal(isOfferHidden("mobile-city"),true);
  advance(1);
  assert.equal(isOfferHidden("mobile-city"),false);
  saved.set([...saved.keys()][0],"broken");
  assert.equal(isOfferHidden("mobile-city"),false);
  block();
  assert.doesNotThrow(()=>hideOffer("web-home"));
  assert.equal(isOfferHidden("web-home"),false);
});

test("A write failure remembers only a valid placement within the document for at most seven days",()=>{
  const {isOfferDismissed,hideOffer,saved,advance,block}=fixture();
  block();
  hideOffer("mobile-home");
  hideOffer("web-home");
  hideOffer("__proto__");
  assert.equal(isOfferDismissed("mobile-home"),true);
  assert.equal(isOfferDismissed("mobile-city"),false);
  assert.equal(isOfferDismissed("__proto__"),false);
  assert.equal(fixture().isOfferDismissed("mobile-home"),false);
  assert.equal(saved.size,0);
  advance(7*86400000-1);
  assert.equal(isOfferDismissed("web-home"),true);
  advance(1);
  assert.equal(isOfferDismissed("web-home"),false);
  assert.equal(isOfferDismissed("mobile-home"),false);
});

test("Local preflight reports seven placements without logging any configured URL or parameter",()=>{
  const run=values=>spawnSync(process.execPath,["scripts/check-travel-offers.mjs"],{
    encoding:"utf8",env:{SystemRoot:process.env.SystemRoot,...values},
  });
  const ok=run({NEXT_PUBLIC_BOOKING_AFFILIATE_URL:"https://www.booking.com/?aid=CANARY",VITE_GYG_OFFER_URL:"off"});
  assert.equal(ok.status,0);
  assert.equal(ok.stdout.trim().split("\n").length,7);
  assert.equal(ok.stdout.match(/özel bağlantı/g)?.length,2);
  assert.match(ok.stdout,/mobile-city · GetYourGuide · kapalı/);
  const invalid=run({VITE_AIRALO_OFFER_URL:"https://example.invalid/?token=CANARY",NEXT_PUBLIC_GYG_AFFILIATE_URL:"http://CANARY"});
  assert.equal(invalid.status,1);
  assert.equal(invalid.stdout.match(/geçersiz ayar/g)?.length,3);
  for(const result of [ok,invalid])assert.doesNotMatch(result.stdout+result.stderr,/CANARY|https?:\/\//);
});
