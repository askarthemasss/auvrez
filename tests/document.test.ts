import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Host} from '../src/host.ts';
import {maxDocumentBytes} from '../src/document.ts';
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
test('actual owner-selected project document via reference read-only Filesystem MCP and scoped agent MCP',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'auvrez-real-doc-')),dir=join(temp,'fixture');
 let host:Host|undefined,client:Client|undefined;
 const source=join(temp,'actual-README.md'),original=readFileSync(resolve('README.md'));
 // Use actual project document bytes but isolate the selected source from concurrent working-tree edits.
 writeFileSync(source,original);
 try{
  host=Host.init(dir);
  await assert.rejects(host.read('document.read',{}),/capability denied/);
  const snapshot=host.importDocument(source);
  assert.deepEqual(snapshot,{version:1,sha256:hash(original),bytes:original.length});
  assert.deepEqual(readFileSync(source),original);
  // Selecting a document does not grant permission to the model; owner activates a reviewed settings change.
  await assert.rejects(host.read('document.read',{}),/capability denied/);
  const id=host.control.propose({capabilities:['document.read']});host.control.activate(id,host.control.preview(id).digest);
  const actual=await host.read('document.read',{}) as {content:string;sha256:string;bytes:number;provider:string};
  assert.equal(actual.content,original.toString('utf8'));assert.equal(actual.sha256,hash(original));assert.equal(actual.bytes,original.length);assert.equal(actual.provider,'reference-filesystem-2.6.0');
  await assert.rejects(host.read('document.read',{path:source}),/invalid tool data/);
  assert.equal('importDocument' in host.agent(),false);
  host.close();host=undefined;
  client=new Client({name:'actual-doc-agent-test',version:'1'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/mcp.ts'),'--dir',dir],stderr:'ignore'}),{timeout:60000});
  const {tools}=await client.listTools(undefined,{timeout:60000});assert.ok(!tools.some(t=>/import_document|write_file|read_text_file/.test(t.name)));
  const good=await client.callTool({name:'read_capability',arguments:{capability:'document.read',args:{}}},undefined,{timeout:60000});assert.equal(good.isError,undefined);assert.ok(Array.isArray(good.content)&&good.content[0]?.type==='text');assert.deepEqual(JSON.parse((good.content[0] as any).text),actual);
  const forbidden=await client.callTool({name:'read_capability',arguments:{capability:'document.read',args:{path:source}}},undefined,{timeout:60000});assert.equal(forbidden.isError,true);
  await client.close();client=undefined;
  assert.deepEqual(readFileSync(source),original);
 }finally{if(client)await client.close().catch(()=>{});host?.close();rmSync(temp,{recursive:true,force:true})}
});
test('document import fails closed for oversize/invalid UTF-8/NUL/symlink and altered snapshot',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'auvrez-doc-invalid-')),dir=join(temp,'fixture'),h=Host.init(dir);
 try{
  const binary=join(temp,'bad.txt'),big=join(temp,'big.txt'),nul=join(temp,'nul.txt'),good=join(temp,'valid.txt'),link=join(temp,'link.txt');
  writeFileSync(binary,Buffer.from([0xff,0xfe]));writeFileSync(big,Buffer.alloc(maxDocumentBytes+1,65));writeFileSync(nul,Buffer.from([0,65]));writeFileSync(good,'Local UTF-8 notes: தமிழ்\n');symlinkSync(good,link);
  assert.throws(()=>h.importDocument(binary),/UTF-8/);assert.throws(()=>h.importDocument(big),/byte limit/);assert.throws(()=>h.importDocument(nul),/UTF-8/);assert.throws(()=>h.importDocument(link),/ordinary/);
  const id=h.control.propose({capabilities:['document.read']});h.control.activate(id,h.control.preview(id).digest);await assert.rejects(h.read('document.read',{}),/no valid document/);
  const m=h.importDocument(good);writeFileSync(join(dir,'documents',m.sha256+'.txt'),'changed');
  await assert.rejects(h.read('document.read',{}),/integrity mismatch/);
  assert.equal(readFileSync(good,'utf8'),'Local UTF-8 notes: தமிழ்\n');
 }finally{h.close();rmSync(temp,{recursive:true,force:true})}
});
