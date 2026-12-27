import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Host} from '../src/host.ts';
import {tickets} from '../src/fixture.ts';
function counts(dir:string,id:string){const db=tickets(dir);try{return {rows:Number((db.prepare('SELECT count(*) n FROM tickets WHERE id=?').get(id) as any).n),dispatches:Number((db.prepare('SELECT count(*) n FROM dispatches WHERE requested=?').get(id) as any).n)}}finally{db.close()}}
test('agent-facing MCP denied raw authority; real owner-approved capability survives SIGKILL as unknown without redispatch',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'auvrez-ci-mcp-')),dir=join(temp,'fixture'),id='ci-crash-proof';
 let host:Host|undefined,client:Client|undefined;
 const cli=(...args:string[])=>{const p=spawnSync(process.execPath,['src/cli.ts','--dir',dir,...args],{cwd:process.cwd(),encoding:'utf8',timeout:120000});assert.equal(p.status,0,p.error?.message??p.stderr);return JSON.parse(p.stdout)}
 try{
  host=Host.init(dir);const c=host.control,p=c.propose({draftOnly:false});c.activate(p,c.preview(p).digest);c.enqueue('support','ci-event');
  for(const e of c.projection().events.filter(e=>e.status==='queued'))c.runGoal(String(e.id));
  await host.sync();host.close();host=undefined;
  client=new Client({name:'auvrez-ci-agent',version:'1'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/mcp.ts'),'--dir',dir],stderr:'ignore'}),{timeout:60000});
  const names=(await client.listTools(undefined,{timeout:60000})).tools.map(t=>t.name).sort();
  assert.deepEqual(names,['get_receipt','inspect_responsibilities','list_capabilities','preview_settings_change','propose_settings_change','queue_wake','read_capability','request_capability']);
  const list=await client.callTool({name:'list_capabilities',arguments:{}},undefined,{timeout:60000});
  assert.equal(list.isError,undefined);
  assert.ok(Array.isArray(list.content)&&list.content[0]?.type==='text');
  const catalogue=JSON.parse((list.content[0] as any).text),contract=catalogue.find((entry:any)=>entry.id==='ticket.create').contract;
  assert.deepEqual(contract.inputSchema.required,['id','title','body']);
  assert.equal(contract.verifier.recipe.observer,'read_ticket');
  assert.match(contract.manifestDigest,/^[a-f0-9]{64}$/);assert.match(contract.recipeDigest,/^[a-f0-9]{64}$/);
  assert.equal(catalogue.find((entry:any)=>entry.id==='document.read').available,false);
  assert.deepEqual(counts(dir,id),{rows:0,dispatches:0});
  const wrong=await client.callTool({name:'request_capability',arguments:{capability:'ticket.create',args:{id,title:'CI crash',body:'synthetic'},grant:'grant-repo-a'}},undefined,{timeout:60000});assert.equal(wrong.isError,true);
  const r=await client.callTool({name:'request_capability',arguments:{capability:'ticket.create',args:{id,title:'CI crash',body:'synthetic'},grant:'grant-support'}},undefined,{timeout:60000});
  assert.equal(r.isError,undefined);assert.ok(Array.isArray(r.content)&&r.content[0]?.type==='text');const request=JSON.parse((r.content[0] as any).text);assert.equal(request.binding.manifestDigest,contract.manifestDigest);assert.equal(request.binding.recipeDigest,contract.recipeDigest);assert.deepEqual(counts(dir,id),{rows:0,dispatches:0});
  await client.close();client=undefined;
  cli('approve',request.id,request.digest);cli('sync');
  const script="import {Host} from "+JSON.stringify(pathToFileURL(resolve('src/host.ts')).href)+";const h=new Host(process.argv[1],(phase,name)=>{if(phase==='after'&&name==='create_ticket')process.kill(process.pid,'SIGKILL')});await h.dispatch(process.argv[2]);";
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,dir,request.id],{cwd:process.cwd(),encoding:'utf8',timeout:120000});
  assert.equal(child.signal,'SIGKILL',child.error?.message??child.stderr);const before=counts(dir,id);assert.deepEqual(before,{rows:1,dispatches:1});
  const receipt=cli('receipt',request.id),replay=cli('dispatch',request.id);assert.equal(receipt.receipt.state,'outcome_unknown');assert.equal(receipt.approval,'consumed');assert.equal(replay.id,request.id);assert.equal(replay.receipt.state,'outcome_unknown');const review=cli('review-request',request.id);assert.equal(review.approval.status,'consumed');assert.equal(review.approval.digest,request.digest);assert.equal(typeof review.admitted,'number');assert.equal(review.authorizationChecked,false);assert.equal(review.effectDispatched,false);assert.deepEqual(counts(dir,id),before);
 }finally{if(client)await client.close().catch(()=>{});host?.close();rmSync(temp,{recursive:true,force:true})}
});
