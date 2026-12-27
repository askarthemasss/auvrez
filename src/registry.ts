import {z} from 'zod';
import {hash} from './settings.ts';
import Ajv from 'ajv/dist/2020.js';
import type {Tool} from '@modelcontextprotocol/sdk/types.js';
import {compileRecipe} from './recipe/recipe.js';
const ajv=new Ajv.default({strict:true});
const str=(max:number,pattern?:string)=>({type:'string',minLength:1,maxLength:max,...(pattern?{pattern}:{})});
const obj=(properties:Record<string,object>)=>({type:'object' as const,properties,required:Object.keys(properties),additionalProperties:false});
const id=str(64,'^[a-zA-Z0-9][a-zA-Z0-9_-]*$');
const branch=str(80,'^[a-zA-Z0-9][a-zA-Z0-9_-]*$');
const sha=str(40,'^[0-9a-f]{40}$');
const maybe=(max:number)=>({type:'string',maxLength:max});
const read=(name:string,inputSchema:Tool['inputSchema'],outputSchema:Tool['outputSchema']):Tool=>({name,inputSchema,outputSchema,annotations:{readOnlyHint:true}});
const write=(name:string,inputSchema:Tool['inputSchema'],outputSchema:Tool['outputSchema']):Tool=>({name,inputSchema,outputSchema,annotations:{readOnlyHint:false}});
export const providers={
 document:{id:'reference-filesystem-2.6.0-readonly',scope:'repo-b',tools:[read('read_selected_document',obj({}),obj({content:maybe(32768),sha256:str(64,'^[a-f0-9]{64}$'),bytes:{type:'integer',minimum:0,maximum:32768},provider:str(64)}))]},
 research:{id:'research-fixture-v1',scope:'repo-b',tools:[read('read_document',obj({}),obj({content:maybe(8192)}))]},
 support:{id:'support-fixture-v1',scope:'support',tools:[
 read('read_ticket',obj({id}),obj({id:maybe(64),title:maybe(160),body:maybe(2000)})),
 write('create_ticket',obj({id,title:str(160),body:str(2000)}),obj({id}))]},
 git:{id:'git-fixture-v1',scope:'repo-a',tools:[
 read('read_branch',obj({name:branch}),obj({name:maybe(80),base:maybe(40)})),
 write('create_branch',obj({name:branch,base:sha}),obj({name:branch}))]}
} as const;
export type ProviderKey=keyof typeof providers;
const manifestSchema=z.strictObject({version:z.literal(1),id:z.string().min(1).max(80),provider:z.enum(['research','support','git','document']),scope:z.enum(['repo-a','repo-b','support']),tool:z.string().min(1).max(80),effect:z.enum(['read','ownerApproval']),secretRefs:z.array(z.never()).length(0),observer:z.string().optional(),fields:z.array(z.string()).max(8).optional(),observerArg:z.string().optional()});
export type Manifest=z.infer<typeof manifestSchema>;
const entries=[
 {version:1,id:'document.read',provider:'document',scope:'repo-b',tool:'read_selected_document',effect:'read',secretRefs:[]},
 {version:1,id:'research.read',provider:'research',scope:'repo-b',tool:'read_document',effect:'read',secretRefs:[]},
 {version:1,id:'ticket.read',provider:'support',scope:'support',tool:'read_ticket',effect:'read',secretRefs:[]},
 {version:1,id:'ticket.create',provider:'support',scope:'support',tool:'create_ticket',effect:'ownerApproval',secretRefs:[],observer:'read_ticket',fields:['id','title','body'],observerArg:'id'},
 {version:1,id:'git.read',provider:'git',scope:'repo-a',tool:'read_branch',effect:'read',secretRefs:[]},
 {version:1,id:'git.branch',provider:'git',scope:'repo-a',tool:'create_branch',effect:'ownerApproval',secretRefs:[],observer:'read_branch',fields:['name','base'],observerArg:'name'}
].map(m=>manifestSchema.parse(m));
export function manifests(){return entries.map(m=>structuredClone(m))}
export function resolveManifest(input:unknown):Manifest{const m=manifestSchema.parse(input),trusted=entries.find(x=>x.id===m.id);if(!trusted||hash(m)!==hash(trusted))throw Error('untrusted manifest, code review required');return m}
export function capability(id:string):Manifest{const item=entries.find(x=>x.id===id);if(!item)throw Error('unknown capability');return resolveManifest(item)}
export function toolFor(m:Manifest){const p=providers[m.provider];if(p.scope!==m.scope)throw Error('provider scope mismatch');const t=p.tools.find(x=>x.name===m.tool);if(!t)throw Error('unknown trusted tool');return t}
export function validate(schema:object,value:unknown){if(!ajv.compile(schema)(value))throw Error('invalid tool data');return value}
export function recipeFor(m:Manifest){
 if(m.effect!=='ownerApproval'||!m.observer||!m.fields||!m.observerArg)throw Error('no reviewed effect recipe');
 const ref=(ref:string,path:string)=>({ref,path:'/'+path});
 return {version:1,provider:providers[m.provider].id,action:m.tool,observer:m.observer,observerArgs:{[m.observerArg]:ref('input',m.observerArg)},captureBefore:false,checks:m.fields.map(f=>({equals:{actual:ref('observed',f),expected:ref('input',f)}}))};
}

// One digest definition is shared by catalogue inspection and actual approval binding.
export function manifestDigestFor(m:Manifest){return hash({manifest:m,tools:providers[m.provider].tools})}
export function contractFor(id:string){
 const m=capability(id),tool=toolFor(m);
 const recipe=m.effect==='ownerApproval'?recipeFor(m):null;
 const compiled=recipe?compileRecipe({tools:providers[m.provider].tools},recipe):null;
 return structuredClone({
  providerIdentity:providers[m.provider].id,
  manifestDigest:manifestDigestFor(m),
  inputSchema:tool.inputSchema,outputSchema:tool.outputSchema??null,
  recipeDigest:compiled?.digest??null,
  verifier:recipe&&m.observer?{recipe,tool:providers[m.provider].tools.find(t=>t.name===m.observer)!}:null
 });
}
