import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync,type SpawnSyncReturns} from 'node:child_process';
import {Host} from '../src/host.ts';
import {tickets} from '../src/fixture.ts';

for(const interrupted of [false,true])test(`concurrent same-ID dispatcher returns ${interrupted?'unknown':'verified'} receipt without redispatch`,async()=>{
 const temp=mkdtempSync(join(tmpdir(),'auvrez-concurrent-')),dir=join(temp,'fixture');
 let h:Host|undefined;
 try{
  h=Host.init(dir);const c=h.control,p=c.propose({draftOnly:false});c.activate(p,c.preview(p).digest);c.enqueue('support','race-event');
  for(const e of c.projection().events.filter(e=>e.status==='queued'))c.runGoal(String(e.id));
  const req=h.request('ticket.create',{id:'race-target',title:'Race target',body:'Disposable fixture only'},'grant-support');
  c.approve(req.id,req.digest);await h.sync();h.close();h=undefined;
  let competitor:SpawnSyncReturns<string>|undefined;
  // Interleave deterministically after the caller's initial admission check but before its actual observer read.
  // The competitor is a separate process with its own real MCP client/provider and the exact same request ID.
  h=new Host(dir,(phase,name)=>{
   if(competitor||phase!=='observe'||name!=='read_ticket')return;
   const command=interrupted?['--input-type=module','-e',`import {Host} from ${JSON.stringify(pathToFileURL(resolve('src/host.ts')).href)};const worker=new Host(process.argv[1],(phase,name)=>{if(phase==='after'&&name==='create_ticket')process.kill(process.pid,'SIGKILL')});await worker.dispatch(process.argv[2]);`,dir,req.id]:['src/cli.ts','--dir',dir,'dispatch',req.id];
   competitor=spawnSync(process.execPath,command,{cwd:process.cwd(),encoding:'utf8',timeout:120000});
  });
  const concurrent=await h.dispatch(req.id);
  assert.ok(competitor);
  if(interrupted)assert.equal(competitor.signal,'SIGKILL',competitor.error?.message??competitor.stderr);
  else{assert.equal(competitor.status,0,competitor.error?.message??competitor.stderr);assert.equal(JSON.parse(competitor.stdout).receipt.state,'desired_state_verified')}
  assert.equal(concurrent.id,req.id);assert.equal(concurrent.approval,'consumed');
  assert.equal(concurrent.receipt.state,interrupted?'outcome_unknown':'desired_state_verified');
  assert.deepEqual(await h.dispatch(req.id),concurrent);
  const db=tickets(dir);try{
   assert.equal(Number((db.prepare('SELECT count(*) AS n FROM tickets WHERE id=?').get('race-target') as {n:number}).n),1);
   assert.equal(Number((db.prepare('SELECT count(*) AS n FROM dispatches WHERE requested=?').get('race-target') as {n:number}).n),1);
  }finally{db.close()}
 }finally{h?.close();rmSync(temp,{recursive:true,force:true})}
});
