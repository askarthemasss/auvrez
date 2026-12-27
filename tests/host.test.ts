import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,unlinkSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Host} from '../src/host.ts';
import {capability,resolveManifest} from '../src/registry.ts';
import {git,tickets} from '../src/fixture.ts';
const create=()=>{const root=mkdtempSync(join(tmpdir(),'auvrez-test-')),dir=join(root,'fixture');return {root,dir,h:Host.init(dir)}};
const clean=(x:ReturnType<typeof create>)=>{x.h.close();rmSync(x.root,{recursive:true,force:true})};
function activate(h:Host,patch:unknown){const id=h.control.propose(patch);h.control.activate(id,h.control.preview(id).digest)}
function ready(h:Host){const c=h.control;activate(h,{draftOnly:false});for(const id of ['support','repo-a','repo-b'])c.enqueue(id,'initial:'+id);for(const e of c.projection().events.filter(e=>e.status==='queued'))c.runGoal(String(e.id))}
const fakeSync=(h:Host)=>h.control.syncWith(async()=>{});
function request(h:Host,id='task-1'){return h.request('ticket.create',{id,title:'Title',body:'Exact body'},'grant-support')}
async function approve(h:Host,id='task-1'){const a=request(h,id);h.control.approve(a.id,a.digest);await fakeSync(h);return a}
function count(dir:string){const db=tickets(dir);try{return Number((db.prepare('SELECT count(*) AS n FROM dispatches').get() as any).n)}finally{db.close()}}
test('manifest strictly pinned; owner activation, default deny, and actual MCP read',async()=>{const x=create();try{
 assert.throws(()=>resolveManifest({...capability('ticket.create'),effect:'read'}));assert.throws(()=>resolveManifest({...capability('research.read'),secretRefs:['API_KEY']}));
 assert.throws(()=>request(x.h));assert.throws(()=>x.h.request('git.branch',{name:'z',base:'0'.repeat(40)},'grant-support'));
 assert.match((await x.h.read('research.read',{}) as any).content,/synthetic/);await assert.rejects(x.h.read('ticket.create',{id:'x',title:'x',body:'x'}));await assert.rejects(x.h.read('research.read',{x:'leak'}));
 const proposal=x.h.agent().propose({capabilities:['ticket.read']});assert.equal(x.h.available().find(a=>a.id==='research.read')?.enabled,true);
 x.h.control.activate(proposal,x.h.control.preview(proposal).digest);await assert.rejects(x.h.read('research.read',{}));
 assert.equal('approve' in x.h.agent(),false);assert.equal('dispatch' in x.h.agent(),false);
}finally{clean(x)}});
test('ticket exact effect and Git branch through same dispatcher, native projection, replay',async()=>{const x=create();try{
 ready(x.h);const a=request(x.h);await assert.rejects(x.h.dispatch(a.id));x.h.control.approve(a.id,a.digest);await assert.rejects(x.h.dispatch(a.id),/projection pending/);
 await x.h.sync();const first=await x.h.dispatch(a.id);assert.equal(first.receipt.state,'desired_state_verified');assert.equal((await x.h.read('ticket.read',{id:'task-1'}) as any).body,'Exact body');assert.equal((await x.h.dispatch(a.id)).receipt.state,'desired_state_verified');assert.equal(count(x.dir),1);
 const branch=x.h.request('git.branch',{name:'work',base:git(x.dir,'rev-parse','main')},'grant-repo-a');x.h.control.approve(branch.id,branch.digest);await x.h.sync();assert.equal((await x.h.dispatch(branch.id)).receipt.state,'desired_state_verified');assert.equal(git(x.dir,'rev-parse','work'),git(x.dir,'rev-parse','main'));
 await x.h.sync();const native=await x.h.nativeStatus();assert.equal(native.agent?.metadata?.pilotRevision,x.h.control.current().rev);assert.equal(native.schedules.every(s=>s.status==='paused'),true);
}finally{clean(x)}});
for(const fault of ['before','after','observer'] as const)test('fault '+fault+' with actual MCP provider is honest and never replays',async()=>{const x=create();try{
 ready(x.h);const a=await approve(x.h);x.h.close();let observations=0;
 x.h=new Host(x.dir,(phase,name)=>{if(fault==='observer'&&phase==='observe'&&name==='read_ticket'&&++observations>1)throw Error('lost observer');if(phase===fault&&name==='create_ticket')throw Error('lost response')});
 const r=await x.h.dispatch(a.id);assert.equal(r.receipt.state,fault==='after'?'desired_state_verified':'outcome_unknown');const expected=fault==='before'?0:1;assert.equal(count(x.dir),expected);
 x.h.close();x.h=new Host(x.dir);assert.equal((await x.h.dispatch(a.id)).receipt.state,r.receipt.state);assert.equal(count(x.dir),expected);
}finally{clean(x)}});
test('stale revocation and admission gap: denied pending, unknown admitted, no write',async()=>{const x=create();try{
 ready(x.h);const a=await approve(x.h);x.h.control.revoke('grant-support');await fakeSync(x.h);await assert.rejects(x.h.dispatch(a.id));assert.equal(count(x.dir),0);
 const grant=x.h.control.grant('support','write'),b=x.h.request('ticket.create',{id:'gap',title:'Title',body:'Body'},grant.id);x.h.control.approve(b.id,b.digest);await fakeSync(x.h);x.h.control.claimCapability(b.id,b.binding);
 x.h.close();x.h=new Host(x.dir);assert.equal((await x.h.dispatch(b.id)).receipt.state,'outcome_unknown');assert.equal(count(x.dir),0);
}finally{clean(x)}});
test('preexisting target is rejected rather than falsely claiming causal success',async()=>{const x=create();try{
 ready(x.h);const a=await approve(x.h,'demo');await assert.rejects(x.h.dispatch(a.id),/target already exists/);assert.equal(count(x.dir),0);assert.equal(x.h.status(a.id).admitted,null)
}finally{clean(x)}});
test('tampered fixture symlink denied',()=>{const x=create();try{const p=join(x.dir,'research.txt'),other=join(x.root,'outside.txt');writeFileSync(other,'outside');unlinkSync(p);symlinkSync(other,p);assert.throws(()=>new Host(x.dir),/tampered fixture path/)}finally{clean(x)}});
test('native Mastra scripted loop calls gated wrappers with exact budget and no owner power',async()=>{const x=create();try{
 const {runScripted}=await import('../src/scripted.ts');
 const r=await runScripted(x.h,[{kind:'read',capability:'research.read',args:{}},{kind:'read',capability:'git.read',args:{name:'main'}}]);
 assert.equal(r.invocations,2);assert.equal((r.outcomes[0] as any).status,'ok');
 const denied=await runScripted(x.h,[{kind:'request',capability:'ticket.create',args:{id:'denied',title:'Title',body:'Body'},grant:'grant-support'}]);assert.equal((denied.outcomes[0] as any).status,'blocked');
 activate(x.h,{budget:1});await assert.rejects(runScripted(x.h,[{kind:'read',capability:'research.read',args:{}},{kind:'read',capability:'git.read',args:{name:'main'}}]),/budget/);
 assert.equal(count(x.dir),0);
}finally{clean(x)}});
test('Git observer distinguishes absent refs from broken repository and blocks admission',async()=>{const x=create();try{
 const healthy=await x.h.read('git.read',{name:'main'}) as {name:string;base:string};assert.equal(healthy.name,'main');assert.match(healthy.base,/^[0-9a-f]{40}$/);
 assert.deepEqual(await x.h.read('git.read',{name:'absent'}),{name:'',base:''});
 ready(x.h);const a=x.h.request('git.branch',{name:'new-branch',base:healthy.base},'grant-repo-a');x.h.control.approve(a.id,a.digest);await fakeSync(x.h);
 // Simulate a damaged disposable repository. Tool errors cannot become evidence of absence.
 unlinkSync(join(x.dir,'repo','.git','HEAD'));
 await assert.rejects(x.h.read('git.read',{name:'main'}),/provider result unavailable/);
 await assert.rejects(x.h.dispatch(a.id),/provider result unavailable/);
 assert.equal(x.h.status(a.id).admitted,null);assert.equal(x.h.status(a.id).receipt,null);
}finally{clean(x)}});

test('ordinary provider read cannot deliver data after a concurrent owner authority change',async()=>{
 const x=create();let reader:Host|undefined;
 try{
  const observed=await x.h.read('research.read',{}) as {content:string};
  assert.match(observed.content,/synthetic/);
  for(const [capability,args,tool,patch] of [
   ['research.read',{},'read_document',{format:'detailed'}],
   ['ticket.read',{id:'demo'},'read_ticket',{capabilities:['research.read','git.read']}],
  ] as const){
   let changed=false;
   reader=new Host(x.dir,(phase,name)=>{
    if(phase==='observe'&&name===tool){activate(x.h,patch);changed=true}
   });
   await assert.rejects(reader.read(capability,args),/authority changed during read/);
   assert.equal(changed,true);
   reader.close();reader=undefined;
  }
  const stable=await x.h.read('research.read',{}) as {content:string};
  assert.deepEqual(stable,observed);
  await assert.rejects(x.h.read('ticket.read',{id:'demo'}),/capability denied/);
 }finally{reader?.close();clean(x)}
});
