import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Host} from '../src/host.ts';
import {tickets} from '../src/fixture.ts';

test('owner reopens exact persisted MCP request without creating approval or dispatching',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'auvrez-owner-review-')),dir=join(temp,'fixture');
 let host:Host|undefined,client:Client|undefined;
 const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','--dir',dir,...args],{cwd:process.cwd(),encoding:'utf8',timeout:120000});
 const json=(...args:string[])=>{const r=cli(...args);assert.equal(r.status,0,r.error?.message??r.stderr);return JSON.parse(r.stdout)};
 const flags={authorizationChecked:false,providerContacted:false,approvalCreated:false,effectDispatched:false};
 try{
  host=Host.init(dir);const c=host.control,p=c.propose({draftOnly:false});c.activate(p,c.preview(p).digest);c.enqueue('support','owner-review-event');
  for(const e of c.projection().events.filter(e=>e.status==='queued'))c.runGoal(String(e.id));
  host.close();host=undefined;
  client=new Client({name:'owner-review-test',version:'1'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/mcp.ts'),'--dir',dir],stderr:'ignore'}),{timeout:60000});
  const listed=await client.listTools();assert.ok(!listed.tools.some(t=>t.name==='review_request'));
  const response=await client.callTool({name:'request_capability',arguments:{capability:'ticket.create',args:{id:'review-target',title:'Review target',body:'Disposable local fixture'},grant:'grant-support'}},undefined,{timeout:60000});
  assert.equal(response.isError,undefined);assert.ok(Array.isArray(response.content)&&response.content[0]?.type==='text');
  const original=JSON.parse((response.content[0] as {text:string}).text);
  await client.close();client=undefined;
  const before=json('status'),legacy=json('receipt',original.id);
  assert.equal(Object.hasOwn(legacy,'digest'),false);
  const reviewed=json('review-request',original.id);
  assert.equal(reviewed.id,original.id);assert.deepEqual(reviewed.binding,original.binding);assert.equal(reviewed.revision,original.revision);assert.equal(reviewed.admitted,null);
  assert.equal(reviewed.approval.digest,original.digest);assert.equal(reviewed.approval.expires,original.expires);assert.equal(reviewed.approval.status,'pending');assert.equal(reviewed.approval.grantid,'grant-support');assert.equal(reviewed.approval.goal,'support');assert.match(reviewed.approval.observationHash,/^[a-f0-9]{64}$/);
  for(const [key,value] of Object.entries(flags))assert.equal(reviewed[key],value);
  assert.equal(reviewed.expiryPassed,false);assert.deepEqual(json('status'),before);
  assert.notEqual(cli('review-request','unknown-id').status,0);assert.deepEqual(json('status'),before);
  host=new Host(dir);
  const expired=host.control.requestCapability('support','grant-support',original.binding,Date.now()-301000);
  host.close();host=undefined;
  const afterExpired=json('status'),expiredReview=json('review-request',expired.id);
  assert.equal(expiredReview.expiryPassed,true);assert.equal(expiredReview.approval.status,'pending');assert.equal(expiredReview.approval.digest,expired.digest);
  assert.notEqual(cli('approve',expired.id,expired.digest).status,0);assert.deepEqual(json('status'),afterExpired);
  json('approve',original.id,reviewed.approval.digest);json('sync');const approved=json('review-request',original.id);
  assert.equal(approved.approval.status,'approved');assert.equal(approved.admitted,null);
  const result=json('dispatch',original.id);assert.equal(result.receipt.state,'desired_state_verified');
  const consumed=json('review-request',original.id);
  assert.equal(consumed.approval.status,'consumed');assert.equal(typeof consumed.admitted,'number');assert.equal(consumed.approval.digest,original.digest);
  for(const [key,value] of Object.entries(flags))assert.equal(consumed[key],value);
  const revoked=json('request','ticket.create',JSON.stringify({id:'revoked-target',title:'Revoked',body:'Disposable local fixture'}),'grant-support');
  json('revoke','grant-support');const revokedBefore=json('status'),revokedReview=json('review-request',revoked.id);
  assert.equal(revokedReview.approval.status,'invalidated');assert.equal(revokedReview.admitted,null);
  assert.notEqual(cli('approve',revoked.id,revoked.digest).status,0);assert.deepEqual(json('status'),revokedBefore);
  const db=tickets(dir);try{
   assert.equal(Number((db.prepare('SELECT count(*) AS n FROM tickets WHERE id=?').get('review-target') as {n:number}).n),1);
   assert.equal(Number((db.prepare('SELECT count(*) AS n FROM dispatches WHERE requested=?').get('review-target') as {n:number}).n),1);
   assert.equal(Number((db.prepare('SELECT count(*) AS n FROM tickets WHERE id=?').get('revoked-target') as {n:number}).n),0);
  }finally{db.close()}
 }finally{if(client)await client.close().catch(()=>{});host?.close();rmSync(temp,{recursive:true,force:true})}
});
