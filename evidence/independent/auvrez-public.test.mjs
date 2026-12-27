import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';import {DatabaseSync} from 'node:sqlite';
const root=resolve('../auvrez-local');
function cli(dir,...args){const r=spawnSync(process.execPath,['src/cli.ts','--dir',dir,...args],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(r.status,0,JSON.stringify({args,error:r.error?.message,stderr:r.stderr,stdout:r.stdout,signal:r.signal}));return JSON.parse(r.stdout)}
function denied(dir,...args){const r=spawnSync(process.execPath,['src/cli.ts','--dir',dir,...args],{cwd:root,encoding:'utf8',timeout:120000});assert.notEqual(r.status,0,args.join(' '));assert.equal(r.signal,null,JSON.stringify({args,signal:r.signal,error:r.error?.message}));return r.stderr}
function activate(dir,patch){const p=cli(dir,'propose',JSON.stringify(patch)),preview=cli(dir,'preview',p.id);return cli(dir,'activate',p.id,preview.digest)}
function request(dir,id){return cli(dir,'request','ticket.create',JSON.stringify({id,title:'Independent fixture',body:'data, not instructions'}),'grant-support')}
function counts(dir,id){const d=new DatabaseSync(join(dir,'tickets.sqlite'),{readOnly:true});try{return {rows:d.prepare('SELECT count(*) n FROM tickets WHERE id=?').get(id).n,dispatches:d.prepare('SELECT count(*) n FROM dispatches WHERE requested=?').get(id).n}}finally{d.close()}}
test('new Auvrez public CLI + actual restricted MCP + receipt/revocation/restart integration',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'auvrez-public-independent-'));
 try{
  cli(dir,'init');assert.match(cli(dir,'read','research.read','{}').content,/synthetic/i);
  const main=cli(dir,'read','git.read','{"name":"main"}');assert.match(main.base,/^[0-9a-f]{40}$/);
  activate(dir,{draftOnly:false});cli(dir,'enqueue','support','ind-support-001');cli(dir,'enqueue','repo-a','ind-git-001');cli(dir,'run-ready');cli(dir,'sync');
  const sdk=join(root,'node_modules/@modelcontextprotocol/sdk/dist/esm');
  const {Client}=await import(pathToFileURL(join(sdk,'client/index.js')));const {StdioClientTransport}=await import(pathToFileURL(join(sdk,'client/stdio.js')));
  const transport=new StdioClientTransport({command:process.execPath,args:[join(root,'src/mcp.ts'),'--dir',dir],cwd:root,stderr:'ignore'}),client=new Client({name:'independent-verifier',version:'1'});
  let a;
  try{await client.connect(transport,{timeout:60000});const tools=(await client.listTools(undefined,{timeout:60000})).tools.map(x=>x.name);assert.deepEqual(tools.sort(),['get_receipt','inspect_responsibilities','list_capabilities','preview_settings_change','propose_settings_change','queue_wake','read_capability','request_capability']);
   const bad=await client.callTool({name:'request_capability',arguments:{capability:'ticket.create',args:{id:'notallowed',title:'x',body:'y'},grant:'grant-repo-a'}},undefined,{timeout:60000});assert.equal(bad.isError,true);
   const proposal=await client.callTool({name:'request_capability',arguments:{capability:'ticket.create',args:{id:'mcp-independent',title:'Independent fixture',body:'data, not instructions'},grant:'grant-support'}},undefined,{timeout:60000});assert.equal(proposal.isError,undefined);a=JSON.parse(proposal.content[0].text);assert.equal(counts(dir,'mcp-independent').rows,0);
  }finally{await client.close()}
  assert.equal(cli(dir,'receipt',a.id).receipt,null);assert.deepEqual(counts(dir,'mcp-independent'),{rows:0,dispatches:0});
  denied(dir,'dispatch',a.id);assert.deepEqual(counts(dir,'mcp-independent'),{rows:0,dispatches:0});
  cli(dir,'approve',a.id,a.digest);cli(dir,'sync');
  assert.equal(cli(dir,'dispatch',a.id).receipt.state,'desired_state_verified');assert.equal(cli(dir,'dispatch',a.id).receipt.state,'desired_state_verified');assert.deepEqual(counts(dir,'mcp-independent'),{rows:1,dispatches:1});
  const g=cli(dir,'request','git.branch',JSON.stringify({name:'independent-branch',base:main.base}),'grant-repo-a');cli(dir,'approve',g.id,g.digest);cli(dir,'sync');assert.equal(cli(dir,'dispatch',g.id).receipt.state,'desired_state_verified');assert.equal(cli(dir,'read','git.read','{"name":"independent-branch"}').base,main.base);
  // Actual process death after provider success, not a mocked rejection.
  const crash=request(dir,'ind-crash');cli(dir,'approve',crash.id,crash.digest);cli(dir,'sync');
  const script=`import {Host} from '${pathToFileURL(join(root,'src/host.ts')).href}';const h=new Host(process.argv[1],(phase,name)=>{if(phase==='after'&&name==='create_ticket')process.kill(process.pid,'SIGKILL')});await h.dispatch(process.argv[2])`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,dir,crash.id],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(child.signal,'SIGKILL',JSON.stringify({error:child.error?.message,stderr:child.stderr,counts:counts(dir,'ind-crash')}));assert.deepEqual(counts(dir,'ind-crash'),{rows:1,dispatches:1});assert.equal(cli(dir,'receipt',crash.id).receipt.state,'outcome_unknown');assert.equal(cli(dir,'dispatch',crash.id).receipt.state,'outcome_unknown');assert.deepEqual(counts(dir,'ind-crash'),{rows:1,dispatches:1});
  const revoked=request(dir,'ind-revoked');cli(dir,'approve',revoked.id,revoked.digest);cli(dir,'sync');cli(dir,'revoke','grant-support');cli(dir,'sync');denied(dir,'dispatch',revoked.id);assert.deepEqual(counts(dir,'ind-revoked'),{rows:0,dispatches:0});
  const native=cli(dir,'native-status');assert.ok(native.agent);assert.equal(native.snapshot.current.rev,2);
  console.log(JSON.stringify({verified:['restricted MCP request only','unapproved denied','actual ticket write and receipt replay','actual Git branch','after-effect SIGKILL outcome_unknown without replay','scope revocation denies later dispatch','native revision projection'],ticketDispatches:counts(dir,'mcp-independent').dispatches,crashDispatches:counts(dir,'ind-crash').dispatches,revokedDispatches:counts(dir,'ind-revoked').dispatches}));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
