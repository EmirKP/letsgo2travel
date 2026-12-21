import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const jsx = (type, props, key) => ({ type, props: type === 'ForumTranslation' && typeof props.children === 'function' ? { ...props, children: props.children(props.text, props.title) } : props, key });
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
class ApiError extends Error { constructor(message, status = 0, code = '') { super(message); this.status = status; this.code = code; } }
function load(path, imports, globals = {}, expose = '') {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { fileName:path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const loaded = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${code}\n${expose}})`, { Date, Intl, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, ...globals })(name => {
    if (name.endsWith('.css')) return {}; if(name.endsWith('.webp')) return 'empty-art.webp';
    if (Object.hasOwn(imports, name)) return imports[name];
    const localeModule=realLocaleModule(name);if(localeModule)return localeModule;
    throw Error(`Missing import ${name}`);
  }, loaded, loaded.exports);
  return loaded.exports;
}
function nodes(value) { if (!value || typeof value !== 'object' || value.props?.hidden) return []; return [value, ...[value.props?.children].flat(Infinity).flatMap(nodes)]; }
function text(value) { return Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
const find = (tree, type, predicate = () => true) => nodes(tree).find(node => node.type === type && predicate(node.props));
const button = (tree, label) => find(tree, 'button', props => props['aria-label'] === label || text(props.children).trim() === label);
function hookHost() {
  const slots = []; let cursor, effects, dirty, tree;
  const changed = (a, b) => !a || !b || a.length !== b.length || b.some((value, index) => !Object.is(value, a[index]));
  const react = {
    useState(initial) { const index = cursor++; if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[index].value, next => { const value = typeof next === 'function' ? next(slots[index].value) : next; if (!Object.is(value, slots[index].value)) { slots[index].value = value; dirty = true; } }]; },
    useRef(initial) { const index = cursor++; if (!slots[index]) slots[index] = { current: initial }; return slots[index]; },
    useMemo(factory, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: factory() };
      return slots[index].value;
    },
    useCallback(callback, deps) { return react.useMemo(() => callback, deps); },
    useEffect(effect, deps) { const index = cursor++, old = slots[index]; if (changed(old?.deps, deps)) { slots[index] = { ...old, deps }; effects.push(() => { old?.cleanup?.(); slots[index].cleanup = effect(); }); } },
  };
  return { react, render(fn) { for (let pass = 0; pass < 20; pass++) { cursor = 0; effects = []; dirty = false; tree = fn(); effects.forEach(effect => effect()); if (!dirty) return tree; } throw Error('Unstable render'); }, dispose() { slots.forEach(slot => slot?.cleanup?.()); } };
}
const uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const photo = 'data:image/jpeg;base64,/9j/AA==';
const publicStops=load('lib/travel-assistant/places.ts',{});
const mapModel=load('mobile/src/lib/mapJourney.ts',{'./id':{createId:()=>uuid(123)},'../../../lib/travel-assistant/places':publicStops});
const itinerary=load('mobile/src/lib/sharedItinerary.ts',{'./mapJourney':mapModel,'./id':{createId:()=>uuid(456)}});
const samplePost = (n = 1, overrides = {}) => ({ id: uuid(n), author: { key: 'user:me', userId: 'me', username: 'traveller', avatarUrl: null }, caption: `My trip ${n}`, photoUrl: `/api/country-community/social/${uuid(n)}/photo`, createdAt: '2026-10-11T10:00:00Z', visibility: 'public', status: 'published', likeCount: 2, commentCount: 0, liked: false, saved: false, collectionIds: [], isOwn: true, place: { name: 'Ksamil', countryCode: 'AL' }, ...overrides });
const sampleComment = (n = 2) => ({ id: uuid(n), author: { key: 'user:me', userId: 'me', username: 'traveller', avatarUrl: null }, body: 'Beautiful!', parentId: null, createdAt: '2026-10-11T10:10:00Z', status: 'published', isOwn: true });
function environment(storage = new Map()) {
  const requests = [], events = new Map(); let ids = 0;
  const requestJson = (path, options = {}) => { const wait = deferred(); requests.push({ path, options, ...wait }); return wait.promise; };
  const globals = { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, window: { addEventListener: (name, handler) => events.set(name, handler), removeEventListener: name => events.delete(name) } };
  const id = { createId: () => uuid(++ids) };
  const social = load('mobile/src/lib/social.ts', { './api': { requestJson }, './id': id }, globals);
  return { requests, storage, events, globals, id, social, requestJson };
}
function harness(kind, initial = {}, env = environment()) {
  const host = hookHost(), calls = { published: [], closed: 0, changed: [], deleted: [], login: 0, profiles: [], places: [], selected: [], handled: 0, blocked: [] };
  const copy = (_, en) => en;
  const i18n = { useI18n: () => ({ copy, dateLocale: 'en-GB', countryName: (_, fallback) => fallback }) };
  const imports = { react: host.react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, '../lib/i18n': i18n, '../lib/social': env.social, '../lib/id': env.id, '../lib/api': { ApiError }, '../lib/localeFormatting': { formatAppDate: value => value.toISOString().slice(0, 10) }, './Icon': { Icon: 'Icon' }, './Sheet': { Sheet: 'Sheet' }, './CommunityAvatar': { CommunityAvatar: 'CommunityAvatar' }, './OfficialBadge': { OfficialBadge: 'OfficialBadge' }, './SocialComposer': { SocialComposer: 'SocialComposer' }, './SocialPhoto': { SocialPhoto: 'SocialPhoto' }, './ForumTranslation': { ForumTranslation: 'ForumTranslation' }, '../lib/communityPhoto': { prepareCommunityPhoto: async () => photo }, '../data/countries': { COUNTRY_LIST: [] }, '../data/countryIso': { alpha2FromAlpha3: x => x }, './CountryPicker': { CountryPicker: 'CountryPicker' } };
  imports['./SocialItinerary'] = {ChooseSocialItinerary:'ChooseSocialItinerary', CopySocialItinerary:'CopySocialItinerary'};
  imports['../lib/sharedItinerary'] = itinerary;
  const path = kind === 'SocialComposer' ? 'mobile/src/components/SocialComposer.tsx' : 'mobile/src/components/SocialHub.tsx';
  const source = load(path, imports, env.globals, kind === 'SocialComposer' ? '' : 'exports.SocialBrowser = SocialBrowser; exports.SocialPostSheet = SocialPostSheet; exports.CollectionsSheet = CollectionsSheet; exports.ReportSheet = ReportSheet;');
  let props = { ownerId: 'me', userId: 'me', accessToken: 'TOKEN', onClose: () => calls.closed++, onPublished: post => calls.published.push(post), onOpenAccount: () => calls.login++, onOpenProfile: key => calls.profiles.push(key), onAddPlace: place => calls.places.push(place), onChanged: post => calls.changed.push(post), onDeleted: (...value) => calls.deleted.push(value), onSelect: collection => calls.selected.push(collection), onIntentHandled: () => calls.handled++, onBlocked: userId => calls.blocked.push(userId), ...initial };
  let tree;
  const h = { ...env, calls, render(next = {}) { props = { ...props, ...next }; tree = host.render(() => source[kind](props)); return tree; }, get tree() { return tree; }, click(label) { const target = button(tree, label); assert.ok(target, `button ${label}`); target.props.onClick(); return h.render(); }, async resolve(index, value) { env.requests[index].resolve({ data: value }); await tick(); return h.render(); }, async reject(index) { env.requests[index].reject(new Error('offline')); await tick(); return h.render(); }, dispose: () => host.dispose() };
  h.render(); return h;
}

test('social drafts are isolated by account, validate corrupted input and retain an idempotency key', () => {
  const env = environment();
  const draft = { ...env.social.emptySocialDraft(), caption: 'A quiet coast', photo, visibility: 'followers', place: 'Ksamil', countryCode: 'AL' };
  assert.equal(env.social.saveSocialDraft('alice', draft), true);
  assert.equal(env.social.readSocialDraft('alice').photo, photo);
  assert.equal(env.social.readSocialDraft('alice').requestId, draft.requestId);
  assert.equal(env.social.readSocialDraft('bob').caption, '');
  env.storage.set('l2t.social.draft.v1.alice', JSON.stringify({ ...draft, photo: 'https://outside.example/private.jpg' }));
  assert.equal(env.social.readSocialDraft('alice').photo, '');
  env.storage.set('l2t.social.draft.v1.alice', 'not-json');
  assert.equal(env.social.readSocialDraft('alice').caption, '');
});

test('Map copy consent is off on draft restore, resets with audience and can be removed without losing the caption',async()=>{
  const env=environment();
  const attachment='✈ LetsGo2Travel · Roma\n1.1  •  45 min · 41.2,12.1 · museum · node/9 · Museo\n#LetsGo2TravelMap';
  const caption='Weekend\n\n'+attachment;
  env.social.saveSocialDraft('me',{...env.social.emptySocialDraft(),photo,caption,visibility:'followers'});
  const h=harness('SocialComposer',{},env);
  const choose=()=>find(h.tree,'ChooseSocialItinerary').props;
  assert.equal(find(h.tree,'textarea').props.value,'Weekend');
  assert.equal(choose().attachment.days[0][0].place.name,'Museo');
  assert.equal(choose().allowed,false);assert.equal(button(h.tree,'Share').props.disabled,true);
  h.click('Share');assert.equal(h.requests.length,0);
  choose().onAllow(true);h.render();assert.equal(button(h.tree,'Share').props.disabled,false);
  find(h.tree,'input',props=>props.type==='radio'&&!props.checked).props.onChange();h.render();
  assert.equal(choose().allowed,false);assert.equal(button(h.tree,'Share').props.disabled,true);
  choose().onChange(choose().attachment.prefix);h.render();
  assert.equal(find(h.tree,'textarea').props.value,'Weekend');assert.equal(choose().attachment,null);
  assert.equal(button(h.tree,'Share').props.disabled,false);
  choose().onChange(caption);h.render();assert.equal(choose().allowed,false);
  choose().onAllow(true);h.render();
  find(h.tree,'textarea').props.onChange({target:{value:'My weekend'}});h.render();
  h.click('Share');assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].options.body.caption,'My weekend\n\n'+attachment);
  await h.resolve(0,samplePost());h.dispose();
});

test('composer persists on close, retries without duplicate IDs and clears only on confirmed upload', async () => {
  const env = environment();
  env.social.saveSocialDraft('me', { ...env.social.emptySocialDraft(), photo, caption: 'Coastal walk', place: 'Ksamil', countryCode: 'AL', visibility: 'followers' });
  const h = harness('SocialComposer', {}, env);
  const share = button(h.tree, 'Share'); share.props.onClick(); share.props.onClick(); h.render();
  assert.equal(h.requests.length, 1, 'Double tap creates one upload');
  assert.equal(h.requests[0].options.headers.Authorization, 'Bearer TOKEN');
  assert.equal(h.requests[0].options.body.visibility, 'followers');
  assert.equal(find(h.tree, 'Sheet').props.dismissible, false);
  await h.reject(0);
  assert.equal(find(h.tree, 'textarea').props.value, 'Coastal walk');
  assert.equal(env.social.readSocialDraft('me').caption, 'Coastal walk');
  h.click('Try again');
  assert.equal(h.requests[0].options.body.requestId, h.requests[1].options.body.requestId);
  await h.resolve(1, samplePost());
  assert.equal(h.calls.published.length, 1);
  assert.equal(env.social.readSocialDraft('me').caption, '');
  h.dispose();
  assert.equal(env.social.readSocialDraft('me').photo, '', 'Unmount cannot resurrect a published draft');
});

test('edited failed draft gets a fresh operation ID and pagehide retains its latest text', async () => {
  const env = environment(); env.social.saveSocialDraft('me', { ...env.social.emptySocialDraft(), photo, caption: 'Before' });
  const h = harness('SocialComposer', {}, env);
  h.click('Share'); await h.reject(0);
  find(h.tree, 'textarea').props.onChange({ target: { value: 'After' } }); h.render();
  env.events.get('pagehide')();
  assert.equal(env.social.readSocialDraft('me').caption, 'After');
  h.click('Share');
  assert.notEqual(h.requests[0].options.body.requestId, h.requests[1].options.body.requestId);
  h.dispose();
  await h.resolve(1, samplePost());
  assert.equal(h.calls.published.length, 0, 'Unmounted account does not open another account\'s post');
});

test('expired upload rotates its operation key and preserves photo/caption across reload, while ordinary retry keeps identity',async()=>{
 const env=environment();env.social.saveSocialDraft('me',{...env.social.emptySocialDraft(),photo,caption:'Keep this memory'});
 const h=harness('SocialComposer',{},env);h.click('Share');
 const original=h.requests[0].options.body.requestId;
 h.requests[0].reject(new ApiError('Expired',409,'social_upload_expired'));await tick();h.render();
 assert.match(text(h.tree),/upload expired/);
 const recovered=env.social.readSocialDraft('me');assert.notEqual(recovered.requestId,original);assert.equal(recovered.photo,photo);assert.equal(recovered.caption,'Keep this memory');
 h.dispose();const reopened=harness('SocialComposer',{},env);reopened.click('Share');
 assert.equal(env.requests[1].options.body.requestId,recovered.requestId);
 await reopened.reject(1);reopened.click('Try again');
 assert.equal(env.requests[2].options.body.requestId,recovered.requestId,'timeout retry must not allocate another object');
 await reopened.resolve(2,samplePost());assert.equal(reopened.calls.published.length,1);reopened.dispose();
});

test('feed preserves old rows on paging error, ignores stale requests and opens notification target once', async () => {
  const h = harness('SocialBrowser', { feed: 'following', initialPostId: uuid(9) });
  assert.equal(h.calls.handled, 1);
  assert.match(h.requests[0].path, /feed=following/);
  assert.equal(h.requests[0].options.headers.Authorization, 'Bearer TOKEN');
  await h.resolve(0, { items: [samplePost()], nextOffset: 20 });
  h.click('Show more'); await h.reject(1);
  assert.match(text(h.tree), /My trip 1/);
  h.render({ revision: 1, initialPostId: undefined });
  assert.equal(h.requests[0].options.signal.aborted, true);
  await h.resolve(2, { items: [samplePost(2)], nextOffset: null });
  assert.match(text(h.tree), /My trip 2/); assert.doesNotMatch(text(h.tree), /My trip 1/);
  h.dispose();
});

test('post likes only change after server success and fast taps send one mutation', async () => {
  const h = harness('SocialPostSheet', { postId: uuid(1) });
  await h.resolve(0, { post: samplePost(), comments: { items: [], nextOffset: null } });
  const like = button(h.tree, '2Like'); like.props.onClick(); like.props.onClick(); h.render();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].options.body.action, 'like');
  await h.reject(1);
  assert.ok(button(h.tree, '2Like'));
  h.click('2Like'); await h.resolve(2, samplePost(1, { liked: true, likeCount: 3 }));
  assert.equal(button(h.tree, '3Like').props['aria-pressed'], true);
  assert.equal(h.calls.changed[0].likeCount, 3);
  h.dispose();
});

test('notification detail loads earlier comments without losing later pages and rejects stale paging responses',async()=>{
 const h=harness('SocialPostSheet',{postId:uuid(1),focusCommentId:uuid(50)});
 const comments=(from,to)=>Array.from({length:to-from+1},(_,i)=>({...sampleComment(from+i),body:`Comment ${from+i}`}));
 try{
  await h.resolve(0,{post:samplePost(),comments:{items:comments(41,60),previousOffset:20,nextOffset:60}});
  h.click('Earlier comments');assert.match(h.requests[1].path,/offset=20/);await h.reject(1);assert.match(text(h.tree),/Comment 50/);assert.ok(button(h.tree,'Earlier comments'));
  h.click('Earlier comments');await h.resolve(2,{post:samplePost(),comments:{items:comments(21,40),previousOffset:0,nextOffset:40}});
  assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,40);h.click('More comments');assert.match(h.requests[3].path,/offset=60/);
  await h.resolve(3,{post:samplePost(),comments:{items:comments(61,65),previousOffset:40,nextOffset:null}});
  h.click('Earlier comments');assert.match(h.requests[4].path,/offset=0/);await h.resolve(4,{post:samplePost(),comments:{items:comments(1,20),previousOffset:null,nextOffset:20}});
  assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,65);assert.equal(button(h.tree,'Earlier comments'),undefined);assert.equal(button(h.tree,'More comments'),undefined);
  h.render({accessToken:'REFRESHED'});await h.resolve(5,{post:samplePost(),comments:{items:comments(41,60),previousOffset:20,nextOffset:60}});
  h.click('Earlier comments');const obsolete=h.requests[6];h.render({accessToken:'NEW_TOKEN'});assert.equal(obsolete.options.signal.aborted,true);
  await h.resolve(7,{post:samplePost(),comments:{items:comments(41,60),previousOffset:20,nextOffset:60}});await h.resolve(6,{post:samplePost(),comments:{items:comments(21,40),previousOffset:0,nextOffset:40}});
  assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,20);assert.doesNotMatch(text(h.tree),/Comment 21/);
 }finally{h.dispose();}
});

test('appended feed keeps more than 200 caption rows mounted for the bounded translation cache',async()=>{
 const h=harness('SocialBrowser');try{
  for(let page=0;page<11;page++){
   if(page)h.click('Show more');
   await h.resolve(page,{items:Array.from({length:20},(_,i)=>samplePost(page*20+i+1)),nextOffset:page===10?null:(page+1)*20});
  }
  assert.equal(nodes(h.tree).filter(n=>n.type==='ForumTranslation').length,220);
  assert.match(text(h.tree),/My trip 1/);assert.match(text(h.tree),/My trip 220/);
 }finally{h.dispose();}
});

test('failed comments retain body and retry ID, post place passes real structured location', async () => {
  const h = harness('SocialPostSheet', { postId: uuid(1) });
  await h.resolve(0, { post: samplePost(), comments: { items: [], nextOffset: null } });
  find(h.tree, 'textarea').props.onChange({ target: { value: 'Beautiful!' } }); h.render();
  find(h.tree, 'form').props.onSubmit({ preventDefault() {} }); h.render(); await h.reject(1);
  assert.equal(find(h.tree, 'textarea').props.value, 'Beautiful!');
  find(h.tree, 'form').props.onSubmit({ preventDefault() {} }); h.render();
  assert.equal(h.requests[1].options.body.requestId, h.requests[2].options.body.requestId);
  await h.resolve(2, sampleComment());
  assert.equal(find(h.tree, 'textarea').props.value, '');
  h.click('Add to my route');
  assert.deepEqual(h.calls.places[0], { name: 'Ksamil', countryCode: 'AL' });
  h.dispose();
});

test('deletion reports server undo deadline; collection membership removal uses the actual saved collection', async () => {
  const h = harness('SocialPostSheet', { postId: uuid(1) });
  await h.resolve(0, { post: samplePost(), comments: { items: [], nextOffset: null } });
  h.click('Delete post'); h.click('Delete');
  const until = new Date(Date.now() + 30_000).toISOString(); await h.resolve(1, { undoUntil: until });
  assert.equal(h.calls.deleted[0][1], until);
  h.dispose();
  const saved = samplePost(1, { saved: true, collectionIds: [uuid(4)] });
  let updated;
  const c = harness('CollectionsSheet', { post: saved, onPostChanged: post => { updated = post; } });
  await c.resolve(0, [{ id: uuid(4), name: 'Summer', postCount: 1 }]);
  c.click('Summer1 posts');
  assert.equal(c.requests[1].options.body.active, false);
  assert.equal(c.requests[1].options.body.collectionId, uuid(4));
  await c.resolve(1, { ...saved, saved: false, collectionIds: [] });
  assert.equal(updated.saved, false);
  c.dispose();
});

test('blocking requires the chosen post/comment target, ignores duplicate taps and preserves the sheet on failure', async () => {
  const h = harness('ReportSheet', { postId: uuid(1), commentId: uuid(2) });
  h.click('Block user');
  assert.equal(h.requests.length, 0, 'Opening confirmation cannot block a user');
  const block = button(h.tree, 'Block'); block.props.onClick(); block.props.onClick(); h.render();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].options.headers.Authorization, 'Bearer TOKEN');
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0].options.body)), { action: 'block', postId: uuid(1), commentId: uuid(2) });
  assert.equal(find(h.tree, 'Sheet').props.dismissible, false);
  await h.reject(0);
  assert.equal(h.calls.blocked.length, 0);
  assert.match(text(h.tree), /Could not block/);
  h.click('Block'); await h.resolve(1, { success: true, userId: 'canonical-comment-author' });
  assert.deepEqual(h.calls.blocked, ['canonical-comment-author']);
  h.dispose();
});

test('blocked social-only author is removed immediately and the server feed refreshes', async () => {
  const h = harness('SocialBrowser');
  await h.resolve(0, { items: [samplePost(1, { author: { userId: 'social-only', key: 'user:social-only', username: 'person', avatarUrl: null }, isOwn: false }), samplePost(2)], nextOffset: null });
  find(h.tree, 'SocialPhoto').props.onOpen(); h.render();
  const detail = nodes(h.tree).find(node => typeof node.type === 'function' && node.type.name === 'SocialPostSheet');
  detail.props.onBlocked('social-only'); h.render();
  assert.doesNotMatch(text(h.tree), /My trip 1/);
  assert.match(text(h.tree), /My trip 2/);
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.calls.blocked, ['social-only']);
  assert.equal(nodes(h.tree).some(node => typeof node.type === 'function' && node.type.name === 'SocialPostSheet'), false);
  h.dispose();
});


test('collection feed omits following filter and comment deep links request the exact page', async()=>{
 const h=harness('SocialBrowser',{feed:'following',collectionId:uuid(90)});try{
  assert.ok(!h.requests[0].path.includes('feed=following'));assert.ok(h.requests[0].path.includes('collectionId='));
 }finally{h.dispose();}
 const detail=harness('SocialPostSheet',{postId:uuid(1),focusCommentId:uuid(25)});try{
  assert.ok(detail.requests[0].path.includes(`commentId=${uuid(25)}`));
 }finally{detail.dispose();}
});

test('own comment edit preserves failed text and deletes only after confirmation; other reason validates before sending',async()=>{
 const post=samplePost(),comment=sampleComment();
 const h=harness('SocialPostSheet',{postId:post.id});try{
  await h.resolve(0,{post,comments:{items:[comment],nextOffset:null}});
  h.click('Edit');let edit=nodes(h.tree).find(n=>n.type==='textarea'&&n.props.value===comment.body);
  edit.props.onChange({target:{value:'My revised comment'}});h.render();
  let form=nodes(h.tree).find(n=>n.type==='form'&&text(n).includes('Edit comment'));form.props.onSubmit({preventDefault(){}});h.render();
  assert.equal(h.requests[1].options.body.action,'comment-edit');assert.equal(h.requests[1].options.body.commentId,comment.id);
  await h.reject(1);assert.ok(nodes(h.tree).some(n=>n.type==='textarea'&&n.props.value==='My revised comment'));
  form=nodes(h.tree).find(n=>n.type==='form'&&text(n).includes('Edit comment'));form.props.onSubmit({preventDefault(){}});h.render();
  await h.resolve(2,{post,comments:{items:[{...comment,body:'My revised comment',editedAt:new Date().toISOString()}],nextOffset:null}});
  h.click('Delete');assert.equal(h.requests.length,3);h.click('Delete comment');
  assert.equal(h.requests[3].options.body.action,'comment-delete');
  await h.resolve(3,{post,comments:{items:[{...comment,isDeleted:true,body:''}],nextOffset:null}});
  assert.match(text(h.tree),/This comment was deleted/);assert.equal(button(h.tree,'Edit'),undefined);
 }finally{h.dispose();}
 const report=harness('ReportSheet',{postId:post.id});try{
  find(report.tree,'select').props.onChange({target:{value:'other'}});report.render();
  assert.match(text(report.tree),/required, at least 5/);
  find(report.tree,'form').props.onSubmit({preventDefault(){}});report.render();assert.equal(report.requests.length,0);assert.match(text(report.tree),/Please enter at least 5/);
  find(report.tree,'textarea').props.onChange({target:{value:'Clear reason'}});report.render();find(report.tree,'form').props.onSubmit({preventDefault(){}});report.render();assert.equal(report.requests.length,1);
 }finally{report.dispose();}
});


test('stale post GET success and errors cannot erase a newly successful comment after token refresh',async()=>{
 for(const failure of [false,true]){
  const h=harness('SocialPostSheet',{postId:uuid(1)});try{
   await h.resolve(0,{post:samplePost(),comments:{items:[],nextOffset:null}});
   h.render({accessToken:'REFRESHED'});
   find(h.tree,'textarea').props.onChange({target:{value:'Beautiful!'}});h.render();find(h.tree,'form').props.onSubmit({preventDefault(){}});h.render();
   await h.resolve(2,sampleComment());assert.match(text(h.tree),/Beautiful!/);assert.equal(find(h.tree,'textarea').props.value,'');
   if(failure){h.requests[1].reject(new ApiError('gone',404));await tick();h.render();}else await h.resolve(1,{post:samplePost(),comments:{items:[],nextOffset:null}});
   assert.match(text(h.tree),/Beautiful!/);assert.doesNotMatch(text(h.tree),/Could not open this post/);
   h.render({accessToken:'FRESH'});await h.resolve(3,{post:samplePost(),comments:{items:[sampleComment(),sampleComment(3)],nextOffset:null}});
   assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,2,'A genuinely newer refresh remains usable');
  }finally{h.dispose();}
 }
});

test('GET started during a write cannot overwrite that write after it completes',async()=>{
 const h=harness('SocialPostSheet',{postId:uuid(1)});try{
  await h.resolve(0,{post:samplePost(),comments:{items:[],nextOffset:null}});
  find(h.tree,'textarea').props.onChange({target:{value:'Beautiful!'}});h.render();find(h.tree,'form').props.onSubmit({preventDefault(){}});h.render();
  h.render({accessToken:'REFRESHED'});await h.resolve(1,sampleComment());await h.resolve(2,{post:samplePost(),comments:{items:[],nextOffset:null}});
  assert.match(text(h.tree),/Beautiful!/);
 }finally{h.dispose();}
});


test('Post search scopes real paged reads, clears stale query matches and preserves current rows during same-query refresh',async()=>{
 const h=harness('SocialBrowser',{searchQuery:'Paris'});try{
  assert.equal(new URL(h.requests[0].path,'https://test').searchParams.get('q'),'Paris');await h.resolve(0,{items:[samplePost(1,{caption:'Paris walk'})],nextOffset:20});
  h.render({revision:1});assert.match(text(h.tree),/Paris walk/,'A same-query refresh keeps unaffected visible posts');await h.resolve(1,{items:[samplePost(1,{caption:'Paris walk'})],nextOffset:20});
  h.render({searchQuery:'Tokyo'});await new Promise(resolve=>setTimeout(resolve,275));h.render();assert.doesNotMatch(text(h.tree),/Paris walk/,'Old-query results disappear before the new query completes');assert.equal(new URL(h.requests[2].path,'https://test').searchParams.get('q'),'Tokyo');
  await h.resolve(2,{items:[],nextOffset:40});assert.match(text(h.tree),/posts checked so far/);h.click('Search other posts');const params=new URL(h.requests[3].path,'https://test').searchParams;assert.equal(params.get('q'),'Tokyo');assert.equal(params.get('offset'),'40');await h.reject(3);assert.ok(button(h.tree,'Search other posts'));
 }finally{h.dispose();}
});

test('feed and gallery retry a failed page without discarding previously loaded rows', async () => {
  for (const gallery of [false, true]) {
    const h = harness('SocialBrowser', { gallery, searchQuery: 'Paris' });
    try {
      await h.resolve(0, { items: [samplePost(1)], nextOffset: 20 });
      h.click('Search other posts');
      await h.resolve(1, { items: [samplePost(2)], nextOffset: 40 });
      h.click('Search other posts');
      await h.reject(2);
      h.click('Try again');
      assert.equal(h.requests[3].path, h.requests[2].path);
      assert.match(h.requests[3].path, /offset=40/);
      await h.resolve(3, { items: [samplePost(2), samplePost(3)], nextOffset: null });
      assert.equal(nodes(h.tree).filter(n => n.type === 'SocialPhoto').length, 3);
      assert.equal(button(h.tree, 'Try again'), undefined);
    } finally { h.dispose(); }
  }
});

test('opening a post and typing a reply reuse unchanged feed and comment rows', async () => {
  const h = harness('SocialBrowser');
  const sheet = harness('SocialPostSheet', { postId: uuid(1) });
  try {
    await h.resolve(0, { items: [samplePost()], nextOffset: null });
    const photo = find(h.tree, 'SocialPhoto');
    photo.props.onOpen(); h.render();
    assert.equal(find(h.tree, 'SocialPhoto'), photo);
    await sheet.resolve(0, { post: samplePost(), comments: { items: [sampleComment()], nextOffset: null } });
    const row = find(sheet.tree, 'article');
    assert.ok(row);
    find(sheet.tree, 'textarea').props.onChange({ target: { value: 'A new draft' } });
    sheet.render();
    assert.equal(find(sheet.tree, 'article'), row);
    sheet.click('Edit');
    assert.notEqual(find(sheet.tree, 'article'), row);
    assert.ok(nodes(sheet.tree).some(n => n.type === 'textarea' && n.props.value === 'A new draft'));
  } finally { h.dispose(); sheet.dispose(); }
});
