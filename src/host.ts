import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Control,type CapabilityBinding} from './control.ts';
import {importDocument,readImportedDocument,forgetDocument,documentAvailable} from './document.ts';
import {fixtureDir,initFixture} from './fixture.ts';
import {capability,contractFor,manifestDigestFor,manifests,providers,recipeFor,toolFor,validate,type Manifest} from './registry.ts';
import {hash,taskFor} from './settings.ts';
import {compileRecipe,validateAction} from './recipe/recipe.js';
import {RecipeRuntime} from './recipe/recipe-runtime.js';
type Hook=(phase:'before'|'after'|'observe',name:string)=>void;
export class Host{
 readonly dir:string;readonly control:Control;private runtime:RecipeRuntime;private hook?:Hook;
 constructor(dir:string,hook?:Hook){this.hook=hook;this.dir=fixtureDir(dir);this.control=new Control(join(this.dir,'control.sqlite'));this.control.current();this.runtime=new RecipeRuntime(join(this.dir,'receipts.sqlite'))}
 static init(dir:string){const d=initFixture(dir);const c=new Control(join(d,'control.sqlite'));try{c.init()}finally{c.close()}return new Host(d)}
 close(){this.runtime.close();this.control.close()}
 available(){const s=this.control.current().settings;return manifests().map(m=>{const enabled=s.capabilities.includes(m.id)&&s[taskFor(m.scope).enabled]===true&&this.control.goals().some(g=>g.id===m.scope&&g.status!=='canceled');return {...m,enabled,available:enabled&&(m.provider!=='document'||documentAvailable(this.dir))}})}
 contracts(){return this.available().map(m=>({...m,contract:contractFor(m.id)}))}
 contract(id:string){const m=capability(id);return {...this.available().find(a=>a.id===m.id)!,contract:contractFor(m.id)}}
 checkContract(id:string,args:unknown){
  const m=capability(id);
  if(m.effect==='ownerApproval')this.compile(m,args);else validate(toolFor(m).inputSchema,args);
  const {enabled,available,contract}=this.contract(id);
  return {capability:m.id,schemaValid:true,enabled,available,manifestDigest:contract.manifestDigest,recipeDigest:contract.recipeDigest,
   authorizationChecked:false,providerContacted:false,approvalCreated:false,effectDispatched:false};
 }
 private allowed(id:string,effect:'read'|'ownerApproval'){const m=capability(id);if(m.effect!==effect||!this.available().some(a=>a.id===id&&a.enabled))throw Error('capability denied');return m}
 private async withProvider<T>(m:Manifest,fn:(p:{id:string;scope:string;list:()=>Promise<any>;call:(name:string,args:any)=>Promise<any>})=>Promise<T>){
  const def=providers[m.provider],providerPath=fileURLToPath(new URL(import.meta.url.endsWith('.ts')?'./provider.ts':'./provider.js',import.meta.url));
  const transport=new StdioClientTransport({command:process.execPath,args:[providerPath,m.provider,this.dir],env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:this.dir},stderr:'ignore'});
  const client=new Client({name:'auvrez-local',version:'0.1.0'});
  try{
   await client.connect(transport,{timeout:60000});
   const list=async()=>{const live=await client.listTools(undefined,{timeout:60000});if(hash(live.tools)!==hash(def.tools))throw Error('provider surface drift');return live};
   await list();
   const p={id:def.id,scope:def.scope,list,call:async(name:string,args:any)=>{
    const t=def.tools.find(x=>x.name===name);if(!t)throw Error('tool not on pinned surface');validate(t.inputSchema,args);
    const phase=t.annotations?.readOnlyHint===true?'observe':'before';this.hook?.(phase,name);
    const r=await client.callTool({name,arguments:args},undefined,{timeout:60000});
    if(t.annotations?.readOnlyHint!==true)this.hook?.('after',name);
    if(r.isError||!r.structuredContent)throw Error('provider result unavailable');validate(t.outputSchema!,r.structuredContent);return r.structuredContent;
   }};
   return await fn(p);
  }finally{await client.close().catch(()=>{})}
 }
 importDocument(source:string){return this.control.documentMutation('import',()=>importDocument(this.dir,source))}
 forgetDocument(){return this.control.documentMutation('forget',()=>forgetDocument(this.dir))}
 async read(id:string,args:unknown){
  const m=capability(id);if(m.effect!=='read')throw Error('capability denied');
  const revision=this.control.readRevision(m.scope,id);
  validate(toolFor(m).inputSchema,args);
  const result=m.provider==='document'
   ?await readImportedDocument(this.dir,()=>this.hook?.('observe','read_selected_document'))
   :await this.withProvider(m,p=>p.call(m.tool,args));
  // Provider and transport cleanup may await; validate at the final read-authority snapshot.
  let current:number;try{current=this.control.readRevision(m.scope,id)}catch{throw Error('capability authority changed during read')}
  if(current!==revision)throw Error('capability authority changed during read');
  validate(toolFor(m).outputSchema!,result);
  return result;
 }
 private compile(m:Manifest,args:unknown){const c=compileRecipe({tools:providers[m.provider].tools},recipeFor(m));if(!validateAction(c,args))throw Error('invalid exact action');return c}
 private bound(m:Manifest,args:unknown):CapabilityBinding{const c=this.compile(m,args);return {capability:m.id,provider:providers[m.provider].id,scope:m.scope,manifestDigest:manifestDigestFor(m),recipeDigest:c.digest,args}}
 request(id:string,args:unknown,grant:string){
  const m=this.allowed(id,'ownerApproval');const binding=this.bound(m,args);return this.control.requestCapability(m.scope,grant,binding)
 }
 reviewRequest(id:string){
  const record=this.control.capability(id);
  return {...record,expiryPassed:record.approval.expires<=Date.now(),
   authorizationChecked:false,providerContacted:false,approvalCreated:false,effectDispatched:false};
 }
 status(id:string){
  const c=this.control.capability(id),r=this.runtime.receipt(id);
  // A claimed intent with no terminal receipt cannot safely be replayed. No automatic re-dispatch.
  const receipt=c.admitted===null?null:(!r||r.state==='approved'?{state:'outcome_unknown',reason:'admitted_without_terminal_dispatch_receipt'}:r);
  return {id,approval:c.approval.status,revision:c.revision,binding:c.binding,admitted:c.admitted,receipt};
 }
 async dispatch(id:string){
  const record=this.control.capability(id);if(record.admitted!==null)return this.status(id);
  try{
   const m=this.allowed(record.binding.capability,'ownerApproval'),binding=this.bound(m,record.binding.args);if(hash(binding)!==hash(record.binding))throw Error('binding drift');
   const compiled=this.compile(m,binding.args);
   if(!this.control.checkCapabilityAdmission(id,binding))return this.status(id);
   // Connect and check metadata/target before claim; after atomic claim revocation cannot undo in-flight work.
   return await this.withProvider(m,async p=>{
    const arg=m.observerArg!;const args=binding.args as Record<string,unknown>;
    const current=await p.call(m.observer!,{[arg]:args[arg]});
    if(current[arg]===args[arg])throw Error('target already exists; no dispatch');
    const admitted=this.control.claimCapability(id,binding);if(!admitted.fresh)return this.status(id);
    this.runtime.review({tools:providers[m.provider].tools},recipeFor(m),compiled.digest);
    this.runtime.approve(id,compiled.digest,m.scope,binding.args);
    try{await this.runtime.execute(id,p)}catch{/* conservative durable status, never retry */}
    return this.status(id);
   })
  }catch(error){
   // Another process may admit this exact ID while we await the preflight observer. It can even
   // commit the target before our read, making a normal replay look like an unrelated conflict.
   // Trust only the durable same-ID admission; never infer success from existing provider data.
   if(this.control.capability(id).admitted!==null)return this.status(id);
   throw error;
  }
 }
 async sync(){const {MastraProjection}=await import('./mastra.ts');return this.control.syncWith(p=>new MastraProjection(join(this.dir,'mastra.sqlite')).apply(p))}
 async nativeStatus(){const {MastraProjection}=await import('./mastra.ts');return new MastraProjection(join(this.dir,'mastra.sqlite')).inspect()}
 agent(){return {capabilities:()=>this.contracts(),read:(id:string,args:unknown)=>this.read(id,args),request:(id:string,args:unknown,grant:string)=>this.request(id,args,grant),status:(id:string)=>this.status(id),...this.control.agent()}}
}
