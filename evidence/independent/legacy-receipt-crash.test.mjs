import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
const root=resolve('../tool-contract-harness');
const imp=p=>import(pathToFileURL(join(root,p)));
const {initialize,workspace,register,scan,snapshot,connectProvider,getProvider}=await imp('src/operator-workspace.js');
const {compileRecipe}=await imp('src/recipe.js');
const {RecipeRuntime}=await imp('src/recipe-runtime.js');
const recipe=JSON.parse(readFileSync(join(root,'recipes/filesystem-append.json'),'utf8'));
test('real filesystem MCP append then process SIGKILL: persisted uncertainty and no blind replay',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'auvrez-independent-'));let rt;
 try{
  initialize(join(temp,'owned'));const w=workspace(join(temp,'owned'));register(w,'filesystem');await scan(w,'filesystem');const p=getProvider(w,'filesystem'),manifest=snapshot(w,'filesystem'),compiled=compileRecipe(manifest,recipe);
  const target=join(p.data,'proof.txt');writeFileSync(target,'base\n');const key='stable-action-001',args={path:'proof.txt',content:'once\n'};
  rt=new RecipeRuntime(w.db);rt.review(manifest,recipe,compiled.digest);rt.approve(key,compiled.digest,p.scope,args);rt.close();rt=null;
  const script=`import {workspace,connectProvider} from '${pathToFileURL(join(root,'src/operator-workspace.js')).href}';import {RecipeRuntime} from '${pathToFileURL(join(root,'src/recipe-runtime.js')).href}';const w=workspace(process.argv[1]),p=await connectProvider(w,'filesystem'),r=new RecipeRuntime(w.db);const provider={...p,call:async (tool,args)=>{const result=await p.call(tool,args);if(tool==='append_file')process.kill(process.pid,'SIGKILL');return result}};await r.execute(process.argv[2],provider)`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,w.home,key],{timeout:120000});assert.equal(child.signal,'SIGKILL',JSON.stringify({error:child.error?.message,stderr:child.stderr?.toString(),file:readFileSync(target,'utf8')}));
  assert.equal(readFileSync(target,'utf8'),'base\nonce\n');rt=new RecipeRuntime(w.db);assert.equal(rt.receipt(key).state,'outcome_unknown');
  let calls=0;const provider=await connectProvider(w,'filesystem');try{const replay=await rt.execute(key,{...provider,call:async(...a)=>{calls++;return provider.call(...a)}});assert.equal(replay.state,'outcome_unknown');assert.equal(calls,0);assert.equal(readFileSync(target,'utf8'),'base\nonce\n');assert.throws(()=>rt.approve(key,compiled.digest,p.scope,{...args,content:'changed'}),/Conflicting/)}finally{await provider.close()}
 }finally{rt?.close();rmSync(temp,{recursive:true,force:true})}
});
