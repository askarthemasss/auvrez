import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Host} from '../src/host.ts';
import {tickets} from '../src/fixture.ts';
const cli=fileURLToPath(new URL('../src/cli.ts',import.meta.url));
const args={id:'contract-demo',title:'A title',body:'A body'};

test('offline contract preflight gives exact reviewed digests, never authorizes or accesses provider',()=>{
 const root=mkdtempSync(join(tmpdir(),'auvrez-contracts-')),dir=join(root,'fixture'),owner=Host.init(dir);
 const h=new Host(dir,()=>{throw Error('preflight unexpectedly called a provider')});
 try{
  const catalogue=h.agent().capabilities(),ticket=catalogue.find(c=>c.id==='ticket.create')!;
  assert.equal(catalogue.length,6);
  assert.deepEqual(ticket.contract.inputSchema.required,['id','title','body']);
  assert.equal(ticket.contract.inputSchema.additionalProperties,false);
  assert.equal(ticket.contract.providerIdentity,'support-fixture-v1');
  assert.equal(ticket.contract.verifier?.recipe.observer,'read_ticket');
  assert.match(ticket.contract.manifestDigest,/^[a-f0-9]{64}$/);
  assert.match(ticket.contract.recipeDigest!,/^[a-f0-9]{64}$/);
  assert.equal(catalogue.find(c=>c.id==='document.read')!.contract.recipeDigest,null);
  assert.equal(catalogue.find(c=>c.id==='document.read')!.available,false);
  assert.equal('checkContract' in h.agent(),false);
  const before=owner.control.projection(),preflight=h.checkContract('ticket.create',args);
  assert.deepEqual(preflight,{capability:'ticket.create',schemaValid:true,enabled:true,available:true,manifestDigest:ticket.contract.manifestDigest,recipeDigest:ticket.contract.recipeDigest,authorizationChecked:false,providerContacted:false,approvalCreated:false,effectDispatched:false});
  assert.throws(()=>h.checkContract('ticket.create',{...args,unexpected:true}));
  assert.throws(()=>h.checkContract('ticket.create',{...args,id:'../unsafe'}));
  assert.throws(()=>h.checkContract('research.read',{unexpected:true}));
  assert.throws(()=>h.checkContract('not-trusted',{}));
  assert.deepEqual(h.checkContract('document.read',{}).available,false);
  assert.throws(()=>h.request('ticket.create',args,'grant-support'));
  assert.deepEqual(owner.control.projection(),before);
  const cliResult=spawnSync(process.execPath,[cli,'--dir',dir,'check-contract','ticket.create',JSON.stringify(args)],{encoding:'utf8',timeout:120_000});
  assert.equal(cliResult.status,0,cliResult.stderr);assert.deepEqual(JSON.parse(cliResult.stdout),preflight);
  const inspect=spawnSync(process.execPath,[cli,'--dir',dir,'contract','ticket.create'],{encoding:'utf8',timeout:120_000});
  assert.equal(inspect.status,0,inspect.stderr);assert.deepEqual(JSON.parse(inspect.stdout),ticket);
  const invalidCli=spawnSync(process.execPath,[cli,'--dir',dir,'check-contract','ticket.create','{}'],{encoding:'utf8',timeout:120_000});
  assert.notEqual(invalidCli.status,0);assert.equal(invalidCli.stdout,'');
  assert.deepEqual(owner.control.projection(),before);
  const proposal=owner.control.propose({draftOnly:false});owner.control.activate(proposal,owner.control.preview(proposal).digest);
  owner.control.enqueue('support','support-ready');
  for(const e of owner.control.projection().events.filter(e=>e.status==='queued'))owner.control.runGoal(String(e.id));
  const request=h.request('ticket.create',args,'grant-support');
  assert.equal(request.binding.manifestDigest,preflight.manifestDigest);
  assert.equal(request.binding.recipeDigest,preflight.recipeDigest);
  assert.equal(owner.control.capability(request.id).approval.status,'pending');
  const db=tickets(dir);try{assert.equal(Number((db.prepare('select count(*) as count from dispatches').get() as any).count),0)}finally{db.close()}
 }finally{h.close();owner.close();rmSync(root,{recursive:true,force:true})}
});
