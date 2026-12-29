import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "https://offline-trips.invalid/";
const start = Date.parse("2026-12-15T12:00:00.000Z");
const day = 86400000;

test("saved trip fallback across tabs, reconnection and offline restarts", async t => {
  const { outputFiles } = await build({
    bundle:true, write:false, outdir:"out", jsx:"automatic", target:"es2022",
    define: {__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
    stdin:{resolveDir:resolve("mobile"),loader:"ts",contents:`
      import * as cache from "./src/lib/offlineTrips";
      import {mapJourneyToSavedRoute} from "./src/lib/mapJourney";
      import {currentTrip, travelDay} from "./src/lib/travelDay";
      const iso="2026-12-15T12:00:00.000Z";
      const center={latitude:48.85,longitude:2.35};
      const cities=[{name:"Paris",code:"CDG",center,alpha3:"FRA",countryCode:"FR"}];
      Date.now=()=>window.now;
      window.cache=cache;
      window.trip=(owner="a",id="primary",patch={})=>({
        id,userId:owner,status:"active",destinationCity:"Paris",destinationCountry:"France",destinationCode:"FR",
        startDate:"2026-12-15",endDate:"2027-02-02",createdAt:iso,updatedAt:iso,appLanguage:"tr",
        flightPnr:"NEVER_STORE",providerFlight:{key:"NEVER_STORE"},checklistItems:[{note:"NEVER_STORE"}],...patch
      });
      window.detail=(owner="a",tripId="primary",updatedAt=iso,name="Test stop")=>{
        const plan={
          version:1,id:"route-"+owner+"-"+tripId,title:"Paris",city:"Paris",center,startDate:null,pace:"balanced",
          createdAt:iso,updatedAt:iso,dayCount:1,interests:[],budgetNote:"",accommodation:null,
          stops:[{id:"stop",order:0,day:1,note:"",priority:"normal",sourceUrl:null,fixedTime:"13:30",durationMinutes:45,
            place:{...center,id:"node/1",category:"museum",name,address:"Example street",sourceUrl:"https://www.openstreetmap.org/node/1",
              website:null,description:null,fetchedAt:iso,hours:null,free:null,accessible:null,representedCountry:null}}]
        };
        return {ownerId:owner,tripId,updatedAt,budget:{note:"NEVER_STORE"},
          route:{ownerId:owner,kind:"saved-route",sourceRouteId:plan.id,sourceSavedAt:iso,routeIndex:0,
            route:mapJourneyToSavedRoute(plan,"tr").plan.routes[0],input:{vibe:[],origin:"NEVER_STORE"}}};
      };
      window.seed=(owner="a")=>{
        if (!cache.cacheTripList(owner,[window.trip(owner)]) ||
            !cache.cacheTripDetails(owner,"primary",window.detail(owner))) throw Error("seed failed");
      };
      window.view=owner=>{
        const rows=cache.readOfflineTrips(owner);
        const trip=currentTrip(rows,owner,cities,Date.now());
        const details=trip&&cache.readOfflineTripDetails(owner,trip.id);
        const view=travelDay({owner,cities,trip,details,now:Date.now(),routes:[],entries:[]});
        const pack=cache.readOfflineItineraries(owner);
        return {city:trip?.destinationCity??null,stop:view?.next?.place.name??null,
          route:details?.route?.route.mapJourney.id??null,count:pack.filter(x=>x.route).length,
          ids:pack.map(x=>x.trip.id),date:trip?.startDate??null};
      };
    `},
  });
  const js = outputFiles.find(file=>file.path.endsWith(".js")).text;
  const browser = await engines[process.env.IMPORT_BROWSER || "chromium"].launch();
  t.after(() => browser.close());

  async function isolated(run) {
    const context=await browser.newContext({locale:"tr-TR",timezoneId:"Europe/Istanbul",serviceWorkers:"block"});
    const issues=[];
    try {
      await context.route("**/*",route=>{
        if(route.request().url()===origin) return route.fulfill({contentType:"text/html",body:'<!doctype html><meta charset="utf-8">'});
        issues.push("unexpected request");
        return route.abort();
      });
      const open=async (time=start)=>{
        const page=await context.newPage();
        page.on("pageerror",e=>issues.push(e.message));
        page.setDefaultTimeout(4000);
        await page.goto(origin);
        await page.evaluate(time=>{window.now=time;},time);
        await page.addScriptTag({content:js});
        return page;
      };
      const first=await open(), second=await open();
      await first.evaluate(()=>window.seed());
      await run({first,second,context,open});
      const rows=await second.evaluate(()=>JSON.stringify(localStorage));
      assert.doesNotMatch(rows,/NEVER_STORE/);
      assert.deepEqual(issues,[]);
    } finally {await context.close();}
  }

  await t.test("read outage during reconnection preserves today's stop after a fresh offline opening",()=>isolated(async ({first,context,open})=>{
    await context.setOffline(true);
    assert.equal(await first.evaluate(()=>navigator.onLine),false);
    await context.setOffline(false);
    await first.evaluate(()=>{
      const get=Storage.prototype.getItem;
      Storage.prototype.getItem=()=>{throw new Error("transient read failure");};
      try {window.cache.cacheTripList("a",[window.trip()]);} finally {Storage.prototype.getItem=get;}
    });
    await context.setOffline(true);
    await first.close();
    const next=await open();
    assert.equal(await next.evaluate(()=>navigator.onLine),false);
    assert.equal(await next.evaluate(()=>window.view("a").stop),"Test stop");
  }));

  await t.test("a changed destination in the second tab does not retain a stop from the old city",()=>isolated(async ({first,second,open})=>{
    await second.evaluate(()=>window.cache.cacheTripList("a",[window.trip("a","primary",{
      destinationCity:"London",destinationCountry:"United Kingdom",destinationCode:"GB",updatedAt:"2026-12-15T12:03:00Z",
    })]));
    const view=await first.evaluate(()=>window.view("a"));
    assert.equal(view.city,"London");
    assert.equal(view.stop,null);
    assert.equal(view.count,0);
    await first.evaluate(()=>window.cache.cacheTripList("a",[window.trip()]));
    assert.equal(await second.evaluate(()=>window.view("a").city),"London");
    await first.evaluate(()=>window.cache.cacheTripDetails("a","primary",window.detail()));
    const next=await open();
    assert.equal(await next.evaluate(()=>window.view("a").stop),null);
    await next.evaluate(()=>window.cache.cacheTripDetails("a","primary",window.detail("a","primary","2026-12-15T12:04:00Z","New stop")));
    assert.equal(await first.evaluate(()=>window.view("a").stop),"New stop");
  }));

  await t.test("a late attachment cannot revive a removed route across reloads",()=>isolated(async ({first,second,open})=>{
    await second.evaluate(()=>window.cache.cacheTripDetails("a","primary",{...window.detail(),route:null,updatedAt:"2026-12-15T12:03:00Z"}));
    await first.evaluate(()=>window.cache.cacheTripDetails("a","primary",window.detail()));
    const next=await open();
    assert.equal(await next.evaluate(()=>window.view("a").stop),null);
    await next.evaluate(()=>window.cache.cacheTripDetails("a","primary",window.detail("a","primary","2026-12-15T12:04:00Z","New stop")));
    assert.equal(await first.evaluate(()=>window.view("a").stop),"New stop");
  }));

  await t.test("the active day survives three upcoming plan downloads in another tab",()=>isolated(async ({first,second,context})=>{
    await second.evaluate(()=>{
      const ids=["b","c","d"];
      window.cache.cacheTripList("a",[window.trip(),...ids.map(id=>window.trip("a",id,{status:"upcoming",startDate:"2027-01-01"}))]);
      for(const id of ids)window.cache.cacheTripDetails("a",id,window.detail("a",id));
    });
    await context.setOffline(true);
    const view=await first.evaluate(()=>window.view("a"));
    assert.equal(view.count,3);
    assert.equal(view.stop,"Test stop");
    assert.equal(view.route,"route-a-primary");
  }));

  await t.test("today's default upcoming trip keeps its stop after next month's plans are opened",()=>isolated(async ({first,second,context})=>{
    await second.evaluate(()=>{
      const ids=["b","c","d"];
      const today=window.trip("a","primary",{status:"upcoming",endDate:"2026-12-15",updatedAt:"2026-12-15T12:04:00Z"});
      window.cache.cacheTripList("a",[today,...ids.map(id=>window.trip("a",id,{status:"upcoming",startDate:"2027-01-01"}))]);
      for(const id of ids)window.cache.cacheTripDetails("a",id,window.detail("a",id));
    });
    await context.setOffline(true);
    const view=await first.evaluate(()=>window.view("a"));
    assert.equal(view.city,"Paris");
    assert.equal(view.stop,"Test stop");
  }));

  await t.test("summary refresh does not indefinitely refresh a route's age",()=>isolated(async ({first,context,open})=>{
    await first.evaluate(now=>{window.now=now;window.cache.cacheTripList("a",[window.trip()]);},start+20*day);
    await context.setOffline(true);
    const next=await open(start+31*day);
    assert.deepEqual(await next.evaluate(()=>window.view("a").ids),["primary"]);
    assert.equal(await next.evaluate(()=>window.view("a").route),null);
  }));

  await t.test("account-local logout and a stale first-tab detail cannot affect the second owner",()=>isolated(async ({first,second,context,open})=>{
    await second.evaluate(()=>window.seed("b"));
    await first.evaluate(()=>window.cache.clearOfflineTrips("a"));
    assert.equal(await first.evaluate(()=>window.cache.cacheTripDetails("a","primary",window.detail())),false);
    await context.setOffline(true);
    const next=await open();
    assert.deepEqual(await next.evaluate(()=>window.view("a").ids),[]);
    assert.equal(await next.evaluate(()=>window.view("b").route),"route-b-primary");
    assert.deepEqual(await next.evaluate(()=>window.view(null).ids),[]);
  }));

  await t.test("a denied logout cleanup cannot erase the next legitimate copy saved in a second tab",()=>isolated(async ({first,second})=>{
    await first.evaluate(()=>{
      const {removeItem,setItem}=Storage.prototype;
      Storage.prototype.removeItem=Storage.prototype.setItem=()=>{throw new Error("writes denied");};
      try {
        window.cache.clearOfflineTrips("a");
        if (window.view("a").stop) throw Error("logout leaked a stale stop");
      } finally { Object.assign(Storage.prototype,{removeItem,setItem}); }
    });
    await second.evaluate(now=>{
      window.now=now;
      window.cache.cacheTripList("a",[window.trip()]);
      window.cache.cacheTripDetails("a","primary",window.detail("a","primary","2026-12-15T12:04:00Z","New stop"));
    },start+5*60000);
    await first.evaluate(now=>{window.now=now;},start+5*60000);
    assert.equal(await first.evaluate(()=>window.view("a").stop),"New stop");
    assert.equal(await second.evaluate(()=>window.view("a").stop),"New stop");
  }));

  await t.test("logout while direct removal is denied stops another tab from reading the stale stop",()=>isolated(async ({first,second,open})=>{
    await first.evaluate(()=>{
      const remove=Storage.prototype.removeItem;
      Storage.prototype.removeItem=()=>{throw new Error("remove denied");};
      try {window.cache.clearOfflineTrips("a");} finally {Storage.prototype.removeItem=remove;}
    });
    assert.equal(await second.evaluate(()=>window.view("a").stop),null);
    const next=await open();
    assert.deepEqual(await next.evaluate(()=>window.view("a").ids),[]);
  }));
});
