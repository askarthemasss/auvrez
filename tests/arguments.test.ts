import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../src/cli.ts',import.meta.url));
const mcp=fileURLToPath(new URL('../src/mcp.ts',import.meta.url));

test('CLI and MCP reject missing or ambiguous explicit fixture paths before touching files',()=>{
 const root=mkdtempSync(join(tmpdir(),'auvrez-arguments-'));try{
  for(const args of [['--dir'],['--dir',''],['--dir','--unexpected'],['--dir','one','--dir','two'],[]]){
   const result=spawnSync(process.execPath,[cli,'init',...args],{cwd:root,encoding:'utf8',timeout:120_000});
   assert.notEqual(result.status,0,JSON.stringify(args));assert.match(result.stderr,/--dir/);
   assert.deepEqual(readdirSync(root),[]);
   const server=spawnSync(process.execPath,[mcp,...args],{cwd:root,encoding:'utf8',timeout:120_000});
   assert.notEqual(server.status,0,JSON.stringify(args));assert.match(server.stderr,/--dir/);
   assert.deepEqual(readdirSync(root),[]);
  }
  const help=spawnSync(process.execPath,[cli,'help'],{cwd:root,encoding:'utf8',timeout:120_000});
  assert.equal(help.status,0);assert.match(help.stdout,/auvrez --dir/);
  const valid=spawnSync(process.execPath,[cli,'--dir','selected','init'],{cwd:root,encoding:'utf8',timeout:120_000});
  assert.equal(valid.status,0,valid.stderr);assert.deepEqual(readdirSync(root),['selected']);
  assert.equal(JSON.parse(valid.stdout).initialized,true);
 }finally{rmSync(root,{recursive:true,force:true})}
});
