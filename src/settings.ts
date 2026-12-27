import { createHash } from 'node:crypto';
export interface Settings { repoA:boolean; repoB:boolean; support:boolean; quiet:boolean; format:'brief'|'detailed'; channel:'owner'|'team'; model:'scripted-small'|'scripted-large'; budget:number; schedule:'hourly'|'daily'; draftOnly:boolean; capabilities:string[] }
export const initial:Settings={repoA:true,repoB:true,support:true,quiet:false,format:'brief',channel:'owner',model:'scripted-small',budget:12,schedule:'hourly',draftOnly:true,capabilities:['research.read','ticket.read','ticket.create','git.read','git.branch']};
export type Json= null|boolean|number|string|Json[]|{[k:string]:Json};
export function canonical(x:unknown):string{
 if(x===null||typeof x==='boolean'||typeof x==='string')return JSON.stringify(x);
 if(typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);
 if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';
 if(typeof x==='object'&&x!==null)return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical((x as Record<string,unknown>)[k])).join(',')+'}';
 throw Error('unsupported JSON');
}
export const hash=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex');
const valid: {[K in keyof Settings]:(x:unknown)=>boolean} = {
 repoA:x=>typeof x==='boolean',repoB:x=>typeof x==='boolean',support:x=>typeof x==='boolean',quiet:x=>typeof x==='boolean',draftOnly:x=>typeof x==='boolean',
 format:x=>x==='brief'||x==='detailed',channel:x=>x==='owner'||x==='team',model:x=>x==='scripted-small'||x==='scripted-large',budget:x=>Number.isInteger(x)&&Number(x)>=1&&Number(x)<=100,schedule:x=>x==='hourly'||x==='daily',capabilities:x=>Array.isArray(x)&&x.length<=6&&new Set(x).size===x.length&&x.every(y=>typeof y==='string'&&['research.read','ticket.read','ticket.create','git.read','git.branch','document.read'].includes(y))};
export function patchSettings(old:Settings,input:unknown):Settings{
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.getPrototypeOf(input)!==Object.prototype)throw Error('patch must be plain JSON object');
 for(const [k,v] of Object.entries(input)){if(!Object.hasOwn(valid,k)||!valid[k as keyof Settings](v))throw Error('invalid setting '+k)}
 return {...old,...input};
}
export type Getter=<K extends keyof Settings>(key:K)=>Settings[K];
export interface Task {id:string;target:string;enabled:keyof Settings;generation:string;opaque?:boolean;run:(get:Getter)=>Json}
export interface Observation {result:Json;reads:string[];definition:string;inputGeneration:string;settingsRevision:number}
export function observe(task:Task,settings:Settings,inputGeneration:string,rev:number):Observation{
 const reads=new Set<string>();
 const get:Getter=(k)=>{if(!Object.hasOwn(valid,k))throw Error('untracked setting');reads.add(k);return settings[k]};
 const result=task.run(get);canonical(result);
 return {result,reads:task.opaque?['*']:[...reads].sort(),definition:task.generation,inputGeneration,settingsRevision:rev};
}
export function affected(obs:Observation|null,task:Task,changed:string[],inputGeneration?:string):boolean{
 return !obs||obs.definition!==task.generation|| (inputGeneration!==undefined&&obs.inputGeneration!==inputGeneration)||obs.reads.includes('*')||obs.reads.some(k=>changed.includes(k));
}
export const tasks:Record<string,Task>={
 repoA:{id:'repo-a',target:'repo-a',enabled:'repoA',generation:'repo-a-v1',run:g=>({target:'repo-a',mode:g('draftOnly')?'draft':'write',format:g('format')})},
 repoB:{id:'repo-b',target:'repo-b',enabled:'repoB',generation:'repo-b-v1',run:g=>({target:'repo-b',mode:g('draftOnly')?'draft':'write',format:g('format')})},
 support:{id:'support',target:'support',enabled:'support',generation:'support-v1',run:(g):Json=>g('quiet')?{mode:'hold'}:{mode:'draft',channel:g('channel'),model:g('model'),budget:g('budget')}},
 opaque:{id:'opaque',target:'support',enabled:'support',opaque:true,generation:'opaque-v1',run:g=>({mode:'draft',format:g('format')})}
};
export const taskFor=(id:string):Task=>{const t=Object.values(tasks).find(t=>t.id===id);if(!t)throw Error('unknown task '+id);return t};
