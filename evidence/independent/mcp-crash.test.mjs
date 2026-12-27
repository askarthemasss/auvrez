import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';import {DatabaseSync} from 'node:sqlite';
const root=resolve('../auvrez-local'),sdk=join(root,'node_modules/@modelcontextprotocol/sdk/dist/esm');
const {Client}=await import(pathToFileURL(join(sdk,'client/index.js')));const {StdioClientTransport}=await import(pathToFileURL(join(sdk,'client/stdio.js')));
const cli=(dir,...args)=>{const r=spawnSync(process.execPath,['src/cli.ts','--dir',dir,...args],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(r.status,0,JSON.stringify({args,error:r.error?.message,stderr:r.stderr}));return JSON.parse(r.stdout)};
function counts(dir,id){const d=new DatabaseSync(join(dir,'tickets.sqlite'),{readOnly:true});try{return {rows:d.prepare('SELECT count(*) n FROM tickets WHERE id=?').get(id).n,dispatches:d.prepare('SELECT count(*) n FROM dispatches WHERE requested=?').get(id).n}}finally{d.close()}}
test('actual agent MCP request + owner CLI approval + real after-commit SIGKILL + durable unknown replay',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'auvrez-mcp-crash-')),ticket='mcp-crash-proof';
 try{
  cli(dir,'init');const p=cli(dir,'propose','{"draftOnly":false}'),v=cli(dir,'preview',p.id);cli(dir,'activate',p.id,v.digest);cli(dir,'run-ready');cli(dir,'sync');
  let req;const transport=new StdioClientTransport({command:process.execPath,args:[join(root,'src/mcp.ts'),'--dir',dir],cwd:root,stderr:'ignore'}),client=new Client({name:'independent-crash-verifier',version:'1'});
  try{await client.connect(transport,{timeout:60000});const response=await client.callTool({name:'request_capability',arguments:{capability:'ticket.create',args:{id:ticket,title:'Crash test',body:'synthetic ticket'},grant:'grant-support'}},undefined,{timeout:60000});assert.equal(response.isError,undefined);req=JSON.parse(response.content[0].text);assert.equal(counts(dir,ticket).dispatches,0)}finally{await client.close()}
  cli(dir,'approve',req.id,req.digest);cli(dir,'sync');
  // Public owner CLI calls precisely Host.dispatch; injected test hook fires only after actual provider result, before RecipeRuntime marks receipt.
  const script=`import {Host} from '${pathToFileURL(join(root,'src/host.ts')).href}';const h=new Host(process.argv[1],(phase,name)=>{if(phase==='after'&&name==='create_ticket')process.kill(process.pid,'SIGKILL')});await h.dispatch(process.argv[2])`;
  const c=spawnSync(process.execPath,['--input-type=module','-e',script,dir,req.id],{cwd:root,encoding:'utf8',timeout:120000});
  assert.equal(c.signal,'SIGKILL',JSON.stringify({error:c.error?.message,stderr:c.stderr,counts:counts(dir,ticket)}));
  const observed=counts(dir,ticket);assert.deepEqual(observed,{rows:1,dispatches:1});
  const receipt=cli(dir,'receipt',req.id);assert.equal(receipt.id,req.id);assert.equal(receipt.receipt.state,'outcome_unknown');assert.equal(receipt.approval,'consumed');assert.notEqual(receipt.admitted,null);
  const replay=cli(dir,'dispatch',req.id);assert.equal(replay.id,req.id);assert.equal(replay.receipt.state,'outcome_unknown');assert.deepEqual(counts(dir,ticket),observed);
  console.log(JSON.stringify({agentRequest:'actual stdio MCP request_capability',ownerApproval:'actual owner CLI approve',kill:'SIGKILL after actual provider call returned following committed ticket insert; before RecipeRuntime independent observer/receipt',localActionId:req.id,actualBeforeReplay:observed,actualAfterReplay:counts(dir,ticket),receiptState:receipt.receipt.state,replayState:replay.receipt.state,interpretation:'Independent fixture DB proves desired ticket exists and dispatch count stayed one; no post-crash recipe-bound observation, so receipt correctly remains unknown, not verified.'}));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
