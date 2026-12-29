import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const browsers = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://favorites.invalid';
const owner = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000002';
const bundle = await build({
  bundle:true,write:false,outdir:'out',jsx:'automatic',target:'es2022',
  define:{__L2T_CONFIG__:JSON.stringify({supabaseUrl:origin,supabaseAnonKey:'local-only'})},
  stdin:{resolveDir:resolve('mobile'),loader:'ts',contents:`
    import { flushFavorites, startFavoriteSync } from './src/lib/favoriteSync';
    import { syncAccountCollection, startAccountCollectionSync } from './src/lib/accountCollectionSync';
    import { readCollection, COLLECTION_CHANGE } from './src/lib/accountCollections';
    import { saveTravelPlace, updateTravelPlaceNote, readSavedPlaces } from './src/lib/savedPlaces';
    import { getFavoriteDestinations, readFavoriteEdits, toggleFavoriteDestination, toggleSavedTravelEvent } from './src/lib/storage';
    const owner='${owner}', other='${other}';
    let writes=0;
    window.addEventListener(COLLECTION_CHANGE, event=>{ if(event.detail.fromSync) writes++; });
    window.qa={
      owner,other,
      favorite:(alpha3,saved=true,id=owner)=>toggleFavoriteDestination({alpha3,name:alpha3},id,saved),
      list:(id=owner)=>({codes:getFavoriteDestinations(id).map(row=>row.alpha3).sort(),pending:readFavoriteEdits(id).length}),
      flush:(id=owner)=>flushFavorites(id,'mock-'+id),
      listen:(id=owner)=>{ window.stopSync?.(); window.stopSync=startFavoriteSync(id,'mock-'+id,()=>{}); },
      add:id=>toggleSavedTravelEvent({id,title:'Event '+id,city:'Example',startsAt:'2030-01-01T00:00:00Z'},owner),
      sync:()=>syncAccountCollection(owner,'mock-'+owner,'saved_events'),
      start:()=>{ window.stopSync=startAccountCollectionSync(owner,'mock-'+owner); },
      events:()=>{const value=readCollection(owner,'saved_events');return{ids:Object.keys(value.document.items).sort(),pending:value.pending.length,revision:value.revision};},
      writes:()=>writes,
      places:()=>readSavedPlaces(owner),
      editNotes:()=>{
        saveTravelPlace({id:'node/1',name:'Museum',latitude:41,longitude:29,category:'museum',
          sourceUrl:'https://www.openstreetmap.org/node/1',fetchedAt:'2026-10-01T00:00:00.000Z',
          description:null,hours:null,free:null,accessible:null,website:null,representedCountry:null},owner);
        for(let i=0;i<12;i++)updateTravelPlaceNote('node/1','note '+i,owner);
      },
    };
  `},
});
const script=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text;

// Both synthetic tabs share browser storage. The simulated service has its
// own keys. No request can reach a remote endpoint, even on an online event.
function mock() {
  const api=window.service={calls:[],issues:[]};
  const read=(key,initial)=>JSON.parse(localStorage.getItem('mock:'+key)??'null')??initial;
  const save=(key,data)=>localStorage.setItem('mock:'+key,JSON.stringify(data));
  const response=(value,status=200)=>new Response(JSON.stringify(value),{status});
  const fail=message=>{api.issues.push(message);throw Error(message);};
  window.fetch=async(url,options)=>{
    const {origin,pathname,searchParams}=new URL(url);
    const body=options.body ? JSON.parse(options.body):null;
    const id=body?.p_owner_id ?? (searchParams.get('id') || searchParams.get('owner_id'))?.slice(3);
    if(origin!==location.origin||![window.qa.owner,window.qa.other].includes(id)||
       options.headers.Authorization!=='Bearer mock-'+id)return fail('unexpected destination or account');
    const kind=body?.p_kind ?? searchParams.get('kind')?.slice(3) ?? 'profile';
    const action=options.method+':'+kind;
    api.calls.push(action);
    if(!navigator.onLine||api.blocked)throw TypeError('simulated connection loss');
    const key=id+':'+kind;
    let result;
    if(pathname==='/rest/v1/profiles'){
      let list=read(key,[]);
      if(options.method==='PATCH'){
        const predicate=searchParams.get('wishlist_countries');
        if('['+predicate.slice(4,-1)+']'!==JSON.stringify(list))return response([]);
        list=body.wishlist_countries;
        save(key,list);
      }
      result=[{id:api.wrongOwner?window.qa.other:id,wishlist_countries:list,visited_countries:[]}];
    }else if(pathname==='/rest/v1/account_collections'){
      const row=read(key,null);
      result=row?[{owner_id:id,kind,...row}]:[];
    }else if(pathname==='/rest/v1/rpc/save_account_collection'){
      const revision=read(key,{revision:0}).revision;
      if(revision!==body.p_expected_revision)return response({code:'40001'},409);
      const row={revision:revision+1,document:body.p_document};
      save(key,row);result=[row];
    }else return fail('unexpected path');
    if(api.lose===action){api.lose=null;throw TypeError('lost response');}
    if(api.hold===action){
      api.hold=null;
      await new Promise(resolve=>{api.release=resolve;});
      api.release=null;
    }
    return response(result);
  };
}

for(const name of (process.env.IMPORT_BROWSER?[process.env.IMPORT_BROWSER]:['chromium','webkit'])) {
  test(name+' · favorites and personal collections',async t=>{
    const browser=await browsers[name].launch();
    t.after(()=>browser.close());

    async function isolated(run){
      const context=await browser.newContext({locale:'tr-TR',serviceWorkers:'block'});
      const issues=[];
      try{
        await context.route('**/*',route=>{
          if(route.request().url()===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'});
          issues.push('external request');return route.abort();
        });
        await context.addInitScript(mock);
        const open=async()=>{
          const page=await context.newPage();
          page.on('pageerror',error=>issues.push(error.message));
          page.setDefaultTimeout(4000);
          await page.goto(origin);
          await page.addScriptTag({content:script});
          return page;
        };
        const a=await open();
        await run({a,open,context});
        for(const page of context.pages()){
          assert.deepEqual(await page.evaluate(()=>service.issues),[]);
          await page.evaluate(()=>window.stopSync?.());
        }
        assert.deepEqual(issues,[]);
      } finally {await context.close();}
    }
    await t.test('a late country save cannot erase a second tab’s accepted favorites',()=>isolated(async({a,open})=>{
      const b=await open();
      await a.evaluate(()=>{qa.favorite('FRA');service.hold='PATCH:profile';window.first=qa.flush();});
      await a.waitForFunction(()=>!!service.release);
      // WebKit propagates localStorage between processes asynchronously.
      // Establish the order of both commits while A's response is held.
      await b.waitForFunction(()=>qa.list().codes.includes('FRA')&&localStorage.getItem('mock:'+qa.owner+':profile'));
      const saved=await b.evaluate(async()=>{qa.favorite('DEU');await qa.flush();return qa.list();});
      assert.deepEqual(saved,{codes:['DEU','FRA'],pending:0});
      await a.waitForFunction(()=>qa.list().pending===0&&qa.list().codes.includes('DEU'));
      await a.evaluate(async()=>{service.release();await window.first;});
      assert.deepEqual(await a.evaluate(()=>qa.list()),saved);
      const fresh=await open();
      assert.deepEqual(await fresh.evaluate(()=>qa.list()),{codes:['DEU','FRA'],pending:0});
      assert.deepEqual(await fresh.evaluate(()=>qa.list(qa.other)),{codes:[],pending:0});
    }));
    await t.test('a late event response cannot rewind a later revision after reopening',()=>isolated(async({a,open})=>{
      const b=await open();
      await a.evaluate(()=>{qa.add('first');service.hold='POST:saved_events';window.first=qa.sync();});
      await a.waitForFunction(()=>!!service.release);
      await b.waitForFunction(()=>qa.events().ids.includes('first')&&localStorage.getItem('mock:'+qa.owner+':saved_events'));
      await b.evaluate(async()=>{qa.add('second');await qa.sync();});
      assert.deepEqual(await b.evaluate(()=>qa.events()),{ids:['first','second'],pending:0,revision:2});
      await a.waitForFunction(()=>qa.events().revision===2);
      await a.evaluate(async()=>{service.release();await window.first;});
      assert.deepEqual(await a.evaluate(()=>qa.events()),{ids:['first','second'],pending:0,revision:2});
      const fresh=await open();
      assert.deepEqual(await fresh.evaluate(()=>qa.events()),{ids:['first','second'],pending:0,revision:2});
      await fresh.evaluate(()=>qa.sync());
      assert.equal(await fresh.evaluate(()=>qa.writes()),0);
    }));
    await t.test('offline changes survive an account switch, restart and reconnect',()=>isolated(async({a,open,context})=>{
      await a.evaluate(()=>{qa.favorite('FRA');service.hold='GET:profile';qa.listen();});
      await a.waitForFunction(()=>!!service.release);
      await a.evaluate(()=>{qa.favorite('ITA',true,qa.other);qa.listen(qa.other);service.release();});
      await a.waitForFunction(()=>qa.list(qa.other).pending===0);
      assert.deepEqual(await a.evaluate(()=>qa.list()),{codes:['FRA'],pending:1});
      await a.evaluate(()=>window.stopSync());await a.close();
      await context.setOffline(true);
      const fresh=await open();
      assert.equal(await fresh.evaluate(()=>navigator.onLine),false);
      await fresh.evaluate(()=>qa.listen());
      await fresh.waitForFunction(()=>service.calls.length===1);
      assert.deepEqual(await fresh.evaluate(()=>qa.list(qa.other)),{codes:['ITA'],pending:0});
      await context.setOffline(false);
      await fresh.evaluate(()=>window.dispatchEvent(new Event('online')));
      await fresh.waitForFunction(()=>qa.list().pending===0);
      assert.deepEqual(await fresh.evaluate(()=>qa.list()),{codes:['FRA'],pending:0});
      assert.equal(await fresh.evaluate(()=>service.calls.filter(call=>call==='PATCH:profile').length),1);
    }));
    await t.test('a lost collection response is confirmed with a read, without another save',()=>isolated(async({a,open})=>{
      await a.evaluate(async()=>{
        qa.add('saved');service.lose='POST:saved_events';
        try {await qa.sync();}catch{return;}
        throw Error('expected interrupted response');
      });
      const fresh=await open();
      await fresh.evaluate(()=>qa.sync());
      assert.deepEqual(await fresh.evaluate(()=>qa.events()),{ids:['saved'],pending:0,revision:1});
      assert.deepEqual(await fresh.evaluate(()=>service.calls),['GET:saved_events']);
    }));
    await t.test('a different profile cannot acknowledge the current account edit',()=>isolated(async({a})=>{
      const state=await a.evaluate(async()=>{
        service.wrongOwner=true;qa.favorite('FRA');await qa.flush();return qa.list();
      });
      assert.deepEqual(state,{codes:['FRA'],pending:1});
      assert.deepEqual(await a.evaluate(()=>service.calls),['GET:profile']);
    }));
    await t.test('a burst of retries shares one failed read and a later successful save',()=>isolated(async({a})=>{
      const first=await a.evaluate(async()=>{
        qa.favorite('FRA');service.blocked=true;
        await Promise.all(Array.from({length:12},()=>qa.flush()));
        return service.calls.length;
      });
      assert.equal(first,1);
      await a.evaluate(async()=>{service.blocked=false;await qa.flush();});
      assert.deepEqual(await a.evaluate(()=>qa.list()),{codes:['FRA'],pending:0});
      assert.equal(await a.evaluate(()=>service.calls.length),3);
    }));
    await t.test('twelve rapid edits produce one note save and no event refresh',()=>isolated(async({a})=>{
      await a.evaluate(()=>qa.start());
      await a.waitForFunction(()=>qa.writes()===2);
      await a.evaluate(()=>{service.calls.length=0;qa.editNotes();});
      await a.waitForFunction(()=>qa.places().pending===0);
      await a.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      assert.deepEqual(await a.evaluate(()=>service.calls),['GET:saved_places','POST:saved_places']);
      assert.equal(await a.evaluate(()=>qa.places().items[0].note),'note 11');
    }));
  });
}
