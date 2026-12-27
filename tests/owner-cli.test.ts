import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Host} from '../src/host.ts';
import {tickets} from '../src/fixture.ts';
const cli=fileURLToPath(new URL('../src/cli.ts',import.meta.url));
const invoke=(dir:string,...args:string[])=>spawnSync(process.execPath,[cli,'--dir',dir,...args],{
 encoding:'utf8',timeout:120_000
});
function rejected(dir:string,...args:string[]){
 const result=invoke(dir,...args);assert.notEqual(result.status,0,result.stderr);
 assert.match(result.stderr,/invalid operands|unknown owner CLI command/);
 assert.equal(result.stdout,'');
}
function success(dir:string,...args:string[]){
 const result=invoke(dir,...args);assert.equal(result.status,0,result.error?.message??result.stderr);
 return JSON.parse(result.stdout);
}
function count(dir:string,id:string){
 const db=tickets(dir);try{return {
  rows:Number((db.prepare('SELECT count(*) AS n FROM tickets WHERE id=?').get(id) as {n:number}).n),
  dispatches:Number((db.prepare('SELECT count(*) AS n FROM dispatches WHERE requested=?').get(id) as {n:number}).n)
 }}finally{db.close()}
}

test('owner CLI rejects unsupported options before fixture creation or approved effect, while valid reads and dispatch still work',async()=>{
 const root=mkdtempSync(join(tmpdir(),'auvrez-owner-cli-')),missing=join(root,'not-created'),dir=join(root,'fixture');
 let owner:Host|undefined;
 try{
  rejected(missing,'init','--dry-run');
  rejected(missing,'unknown-command');
  rejected(missing,'read','--dry-run','{}');
  assert.equal(existsSync(missing),false);

  owner=Host.init(dir);const c=owner.control,p=c.propose({draftOnly:false});
  c.activate(p,c.preview(p).digest);c.enqueue('support','cli-effect-test');
  for(const e of c.projection().events.filter(e=>e.status==='queued'))c.runGoal(String(e.id));

  const id='strict-cli-effect',request=owner.request('ticket.create',{id,title:'Test',body:'Disposable'},'grant-support');
  const pending=c.projection();
  rejected(dir,'approve',request.id,request.digest,'--dry-run');
  assert.deepEqual(c.projection(),pending);
  assert.equal(c.capability(request.id).approval.status,'pending');

  c.approve(request.id,request.digest);await c.syncWith(async()=>{});
  const approved=c.projection();
  rejected(dir,'dispatch',request.id,'--dry-run');
  rejected(dir,'dispatch',request.id,'unexpected');
  rejected(dir,'status','unexpected');
  assert.deepEqual(c.projection(),approved);
  assert.equal(c.capability(request.id).admitted,null);
  assert.deepEqual(count(dir,id),{rows:0,dispatches:0});

  assert.deepEqual(success(dir,'status'),JSON.parse(JSON.stringify(approved)));
  assert.match(success(dir,'read','research.read','{}').content,/synthetic/);
  assert.deepEqual(c.projection(),approved);
  const dispatched=success(dir,'dispatch',request.id);
  assert.equal(dispatched.receipt.state,'desired_state_verified');
  assert.equal(c.capability(request.id).approval.status,'consumed');
  assert.deepEqual(count(dir,id),{rows:1,dispatches:1});
 }finally{owner?.close();rmSync(root,{recursive:true,force:true})}
});
