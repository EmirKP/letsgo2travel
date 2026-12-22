import { config } from './config';
import { addPluginListener } from './capacitor';
import { localIsoDate } from './dates';
import { invitationChannel } from './journeyParty';

type Phase = 'hello'|'ready'|'shown'|'stop';
type Message = {from:string; to:string; seq:number; phase:Phase; done?:boolean};
export type GoalView = {state:'waiting'|'approve'|'confirmed'|'shown'|'closed'|'unavailable'; peerDone?:boolean};
const lifetime = 10*60*1000;
const randomId = (n:number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n))))
  .replaceAll('/','_').replaceAll('+','-').replace(/=+$/,'');
export function weekStart(previous:boolean, now = new Date()){
  return localIsoDate(-((now.getDay()+6)%7) - (previous ? 7 : 0),now);
}
export function goalInvite(previous:boolean, now = new Date()){
  return 'WG-'+weekStart(previous,now).replaceAll('-','')+'-'+(now.getTime()+lifetime).toString(36)+'-'+randomId(16);
}
export function parseGoalInvite(code:string, now = new Date()){
  const match=/^WG-(\d{8})-([0-9a-z]{7,10})-([\w-]{21}[AQgw])$/.exec(code);
  if(!match)return;
  const until=parseInt(match[2],36);
  if(until<=now.getTime()||until>now.getTime()+lifetime+30000)return;
  for(const previous of [false,true]){
    const monday=weekStart(previous,now);
    if(monday.replaceAll('-','')===match[1])return {monday,previous,until};
  }
}

// No goal status is sent until both screens have explicitly approved this pair.
// A new session uses a fresh random identifier, even when rejoining the same code.
export function goalPair(done:boolean){
  const id=randomId(12);
  let seq=0, last=0, peer='', approved=false, theirConsent=false, other:boolean|undefined, closed=false;
  function view():GoalView{
    if(closed)return {state:'closed'};
    if(!peer)return {state:'waiting'};
    if(!approved)return {state:'approve'};
    return other===undefined ? {state:'confirmed'} : {state:'shown',peerDone:other};
  }
  return {
    view,
    approve(){if(peer&&!closed)approved=true;},
    close(){closed=true;other=undefined;},
    message(): Message {
      const basic={from:id,to:peer,seq:++seq};
      if(closed)return {...basic,phase:'stop'};
      if(approved&&theirConsent)return {...basic,phase:'shown',done};
      return {...basic,phase:approved?'ready':'hello'};
    },
    receive(input:unknown){
      if(closed||!input||typeof input!=='object')return false;
      const m=input as Message;
      if(typeof m.from!=='string'||!/^[\w-]{16}$/.test(m.from)||m.from===id||
        (m.to!==id && !(m.phase==='hello' && m.to===''))||
        !Number.isSafeInteger(m.seq)||m.seq<=0||!['hello','ready','shown','stop'].includes(m.phase))return false;
      if(!peer && m.phase!=='hello' && m.phase!=='ready')return false;
      if(peer && peer!==m.from){
        // Never turn a two-person session into a group.
        closed=true;other=undefined;return true;
      }
      if(m.seq<=last || (m.phase==='shown'&&(!approved||typeof m.done!=='boolean')))return false;
      last=m.seq; peer=m.from;
      if(m.phase==='stop'){closed=true;other=undefined;}
      if(m.phase==='ready'||m.phase==='shown')theirConsent=true;
      if(m.phase==='shown')other=m.done;
      return true;
    }
  };
}

export async function connectGoals(code:string,done:boolean,signal:AbortSignal,
  onView:(view:GoalView)=>void,onApprove:(handler:()=>void)=>void){
  const invite=parseGoalInvite(code);
  const offline=()=>navigator.onLine===false;
  if(!invite||offline()||!config.supabaseAnonKey||!config.supabaseUrl.startsWith('https://'))throw Error('unavailable');
  const [cipher,{RealtimeClient}]=await Promise.all([invitationChannel<Message>(code,'goals'),import('@supabase/realtime-js')]);
  if(signal.aborted)return;
  if(offline())return onView({state:'unavailable'});
  if(Date.now()>=invite.until)return onView({state:'closed'});
  // A delayed timer must not let a late click or message revive an old pair.
  let seen=0;
  const shouldClose=()=>offline() || Date.now()>=invite.until || (seen!==0 && Date.now()-seen>12000);
  const conn=new RealtimeClient(config.supabaseUrl.replace(/^https:/,'wss:')+'/realtime/v1',{
    params:{apikey:config.supabaseAnonKey},timeout:10000
  });
  const channel=conn.channel(cipher.topic,{config:{broadcast:{self:false,ack:true}}});
  const pair=goalPair(done);
  let ended=false, subscribed=false;
  let inactive=false, appListener:Awaited<ReturnType<typeof addPluginListener>>=null;
  const hidden=()=>inactive || document.hidden;
  const send=async()=>{
    if(ended||!subscribed||hidden())return;
    if(shouldClose())return close();
    try{
      const body=await cipher.seal(pair.message());
      if(shouldClose())return close();
      if(!ended && !hidden() && (await channel.send({type:'broadcast',event:'goal',payload:{body}}))!=='ok')close(true);
    }catch{close(true);}
  };
  const hide=()=>{if(shouldClose() || (hidden() && pair.view().state!=='waiting'))close();};
  const abort=()=>close();
  const disconnected=()=>close(true);
  function close(error=false){
    if(ended)return;
    ended=true;
    window.clearInterval(timer);
    window.clearTimeout(deadline);
    window.removeEventListener('offline',disconnected);
    document.removeEventListener('visibilitychange',hide);
    void appListener?.remove().catch(()=>{});
    signal.removeEventListener('abort',abort);
    pair.close();
    if(!signal.aborted)onView({state:error?'unavailable':'closed'});
    void (async()=>{
      try{
        if(subscribed&&!offline())await channel.send({type:'broadcast',event:'goal',payload:{body:await cipher.seal(pair.message())}});
      }finally{await conn.disconnect();}
    })().catch(()=>{});
  }
  const deadline=window.setTimeout(()=>close(),Math.max(0,invite.until-Date.now()));
  const timer=window.setInterval(()=>{
    if(shouldClose())return close();
    void send();
  },3000);
  signal.addEventListener('abort',abort,{once:true});
  window.addEventListener('offline',disconnected);
  document.addEventListener('visibilitychange',hide);
  // Capacitor can signal inactivity before (or instead of) visibilitychange.
  // Keep a waiting invite so the host can copy the code to a messaging app.
  void addPluginListener('App','appStateChange',event=>{
    if(ended)return;
    inactive=event.isActive===false;
    hide();
  }).then(listener=>{
    if(ended)void listener?.remove().catch(()=>{});
    else appListener=listener;
  });
  onApprove(()=>{
    if(ended)return;
    if(shouldClose()||hidden())return close();
    pair.approve();onView(pair.view());void send();
  });
  channel.on('broadcast',{event:'goal'},async msg=>{
    const value=await cipher.read(msg.payload?.body);
    if(ended||signal.aborted||hidden())return;
    if(shouldClose())return close();
    if(!pair.receive(value))return;
    seen=Date.now();
    if(pair.view().state==='closed')return close();
    onView(pair.view());
  }).subscribe(state=>{
    if(ended)return;
    subscribed=state==='SUBSCRIBED';
    if(subscribed)void send();
    else close(true);
  });
}
