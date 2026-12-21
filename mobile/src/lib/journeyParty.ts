import type { Coordinates } from '../../../lib/travel-assistant/types';
import { config } from './config';

export type Companion=Coordinates & {id:string;name:string};
type Ping=Companion & {at:number};
const duration=60*60*1000;
const codePattern=/^LT-([a-z0-9]{6,8})-([A-Za-z0-9_-]{22})$/;
function encode(bytes:Uint8Array){
  return btoa(String.fromCharCode(...bytes)).replaceAll('/','_').replaceAll('+','-').replace(/=+$/,'');
}
function decode(s:string){
  return Uint8Array.from(atob(s.replaceAll('_','/').replaceAll('-','+')),c=>c.charCodeAt(0));
}
export function newPartyCode(){
  return 'LT-'+Math.floor((Date.now()+duration)/1000).toString(36)+'-'+encode(crypto.getRandomValues(new Uint8Array(16)));
}
export function partyExpiry(code:string,now=Date.now()){
  const hit=codePattern.exec(code);
  if(!hit)return 0;
  const end=parseInt(hit[1],36)*1000;
  return end>now && end<=now+duration+30000 && encode(decode(hit[2]))===hit[2] ? end : 0;
}
export const partyName=(name:string)=>name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,22);

// Both invitation features use separate topics, codes and payload validators.
export async function invitationChannel<T>(code:string,scope:'walk'|'goals'){
  const raw=decode(code.slice(-22)), utf8=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  const additionalData=utf8.encode(code);
  const topic=scope+'-'+encode(new Uint8Array(await crypto.subtle.digest('SHA-256',additionalData)));
  return {
    topic,
    async seal(p:T) {
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,utf8.encode(JSON.stringify(p)));
      return encode(iv)+'.'+encode(new Uint8Array(data));
    },
    async read(value:unknown):Promise<unknown>{
      if(typeof value!=='string'||value.length>720||!/^[\w-]{16}\.[\w-]+$/.test(value))return;
      try{
        const [iv,data]=value.split('.');
        const decrypted=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData},key,decode(data));
        return JSON.parse(new TextDecoder().decode(decrypted));
      }catch{return;}
    }
  };
}

// The invitation is a bearer secret. Only its digest is used as a topic.
// No database row, trip ID, account profile or GPS history is exchanged.
export async function partyCipher(code:string){
  if(!partyExpiry(code))throw Error('invitation expired');
  const channel=await invitationChannel<Ping>(code,'walk');
  return {
    topic:channel.topic,
    seal:channel.seal,
    async read(value:unknown):Promise<Ping|undefined>{
      try{
        const p=await channel.read(value) as Ping | undefined,now=Date.now();
        if(!partyExpiry(code,now)||!p||typeof p.id!=='string'||!/^[\w-]{16}$/.test(p.id)||typeof p.name!=='string'
          ||!p.name||partyName(p.name)!==p.name||!Number.isSafeInteger(p.at)||now-p.at>22000||p.at>now+5000
          ||typeof p.latitude!=='number'||typeof p.longitude!=='number'||Math.abs(p.latitude)>85.05||Math.abs(p.longitude)>180)return;
        return {id:p.id,name:p.name,at:p.at,latitude:p.latitude,longitude:p.longitude};
      }catch{return;}
    }
  };
}

export type PartyStatus='joining'|'connected'|'unavailable'|'expired';
export async function connectParty(code:string,alias:string,signal:AbortSignal,location:()=>Coordinates|undefined,
  members:(points:Companion[])=>void,status:(state:PartyStatus)=>void){
  const expiry=partyExpiry(code);
  if(!expiry){status('expired');return;}
  const name=partyName(alias);
  if(!name||!config.supabaseAnonKey||!config.supabaseUrl.startsWith('https://'))throw Error('unavailable');
  const [cipher,{RealtimeClient}]=await Promise.all([partyCipher(code),import('@supabase/realtime-js')]);
  if(signal.aborted||document.hidden)return;
  const socket=new RealtimeClient(config.supabaseUrl.replace(/^https:/,'wss:')+'/realtime/v1',{
    params:{apikey:config.supabaseAnonKey},timeout:10000
  });
  const channel=socket.channel(cipher.topic,{config:{broadcast:{self:false,ack:true}}});
  const id=encode(crypto.getRandomValues(new Uint8Array(12)));
  const group=new Map<string,Ping>();
  let closed=false,connected=false,sending=false;
  const active=()=>!closed&&!signal.aborted&&!document.hidden&&Date.now()<expiry;
  const publish=()=>members([...group.values()].map(({id,name,latitude,longitude})=>({id,name,latitude,longitude})));
  const send=async()=>{
    const p=location();
    if(!active()||!connected||sending)return;
    if(!p){status('unavailable');return;}
    sending=true;
    try{
      const body=await cipher.seal({id,name,at:Date.now(),latitude:+p.latitude.toFixed(4),longitude:+p.longitude.toFixed(4)});
      if(active()&&connected){
        const sent=await channel.send({type:'broadcast',event:'walk',payload:{body}});
        if(active())status(sent==='ok'?'connected':'unavailable');
      }
    }catch{if(active())status('unavailable');}finally{sending=false;}
  };
  const timer=window.setInterval(()=>{
    if(!active()){close();if(!signal.aborted)status('expired');return;}
    const count=group.size;
    for(const [k,p] of group)if(Date.now()-p.at>22000)group.delete(k);
    if(count!==group.size)publish();
    void send();
  },6000);
  function close(){
    if(closed)return;
    closed=true;window.clearInterval(timer);group.clear();
    document.removeEventListener('visibilitychange',visibility);
    signal.removeEventListener('abort',close);
    void socket.disconnect().catch(()=>{});
  }
  const visibility=()=>{if(document.hidden)close();};
  signal.addEventListener('abort',close,{once:true});
  document.addEventListener('visibilitychange',visibility);
  channel.on('broadcast',{event:'walk'},async msg=>{
    if(!active())return;
    const p=await cipher.read(msg.payload?.body);
    if(!active()||!p||p.id===id||(group.get(p.id)?.at??0)>=p.at||(!group.has(p.id)&&group.size>=24))return;
    group.set(p.id,p);publish();
  }).subscribe(state=>{
    if(!active())return;
    connected=state==='SUBSCRIBED';
    if(connected)void send();else status('unavailable');
  });
}
