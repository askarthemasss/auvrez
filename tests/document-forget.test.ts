import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync,readdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Host} from '../src/host.ts';
import {readImportedDocument} from '../src/document.ts';
function fixture(){const temp=mkdtempSync(join(tmpdir(),'auvrez-forget-')),dir=join(temp,'fixture'),source=join(temp,'source.txt'),other=join(temp,'other.txt');writeFileSync(source,'Original selected bytes\n');writeFileSync(other,'Replacement selection\n');return {temp,dir,source,other,h:Host.init(dir)}}
function activate(h:Host,patch:unknown){const p=h.control.propose(patch);h.control.activate(p,h.control.preview(p).digest)}
const available=(h:Host)=>h.available().find(m=>m.id==='document.read')?.available;
const managed=(dir:string)=>readdirSync(join(dir,'documents')).filter(n=>/^[a-f0-9]{64}\.txt$/.test(n));
function cleanup(x:ReturnType<typeof fixture>){x.h.close();rmSync(x.temp,{recursive:true,force:true})}
test('owner forget removes only managed snapshots, retains source and unrelated bytes, remains unavailable on restart',async()=>{
 const x=fixture();try{
  assert.deepEqual(x.h.forgetDocument(),{forgotten:false,removedSnapshots:0,removedTemporary:0});
  const first=x.h.importDocument(x.source),second=x.h.importDocument(x.other);
  const p=join(x.dir,'documents');writeFileSync(join(p,'unrelated.txt'),'leave alone');
  writeFileSync(join(p,'.current-11111111-1111-1111-1111-111111111111.tmp'),'interrupted pointer');
  symlinkSync(x.source,join(p,'f'.repeat(64)+'.txt'));
  assert.throws(()=>x.h.importDocument(join(p,first.sha256+'.txt')),/managed document snapshot/);
  activate(x.h,{capabilities:['document.read']});assert.equal(available(x.h),true);
  assert.equal((await x.h.read('document.read',{}) as {sha256:string}).sha256,second.sha256);
  assert.equal('forgetDocument' in x.h.agent(),false);
  const invalid=spawnSync(process.execPath,['src/cli.ts','--dir',x.dir,'forget-document',x.source],{cwd:process.cwd(),encoding:'utf8',timeout:120000});assert.notEqual(invalid.status,0);assert.equal(available(x.h),true);
  const actual=spawnSync(process.execPath,['src/cli.ts','--dir',x.dir,'forget-document'],{cwd:process.cwd(),encoding:'utf8',timeout:120000});assert.equal(actual.status,0,actual.stderr);
  assert.deepEqual(JSON.parse(actual.stdout),{forgotten:true,removedSnapshots:3,removedTemporary:1});
  assert.deepEqual(readdirSync(p),['unrelated.txt']);assert.equal(readFileSync(join(p,'unrelated.txt'),'utf8'),'leave alone');
  assert.equal(readFileSync(x.source,'utf8'),'Original selected bytes\n');assert.equal(readFileSync(x.other,'utf8'),'Replacement selection\n');
  x.h.close();x.h=new Host(x.dir);assert.equal(available(x.h),false);await assert.rejects(x.h.read('document.read',{}),/no valid owner-selected document/);
  assert.deepEqual(x.h.forgetDocument(),{forgotten:false,removedSnapshots:0,removedTemporary:0});
 }finally{cleanup(x)}
});
test('real SIGKILL after durable pointer invalidation cannot restore selection; repeat purge cleans copied bytes',async()=>{
 const x=fixture();try{
  x.h.importDocument(x.source);x.h.importDocument(x.other);activate(x.h,{capabilities:['document.read']});x.h.close();
  const script="import {Host} from "+JSON.stringify(pathToFileURL(resolve('src/host.ts')).href)+";import {forgetDocument} from "+JSON.stringify(pathToFileURL(resolve('src/document.ts')).href)+";const h=new Host(process.argv[1]);h.control.documentMutation('forget',()=>forgetDocument(h.dir,()=>process.kill(process.pid,'SIGKILL')));";
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,x.dir],{cwd:process.cwd(),encoding:'utf8',timeout:120000});
  assert.equal(child.signal,'SIGKILL',child.error?.message??child.stderr);
  assert.equal(existsSync(join(x.dir,'documents','current.json')),false);assert.equal(managed(x.dir).length,2);
  x.h=new Host(x.dir);assert.equal(available(x.h),false);await assert.rejects(x.h.read('document.read',{}),/no valid owner-selected document/);
  assert.deepEqual(x.h.forgetDocument(),{forgotten:true,removedSnapshots:2,removedTemporary:0});assert.equal(managed(x.dir).length,0);assert.equal(readFileSync(x.source,'utf8'),'Original selected bytes\n');assert.equal(readFileSync(x.other,'utf8'),'Replacement selection\n');
 }finally{cleanup(x)}
});
test('same-byte owner forget and reimport invalidates in-flight selection rather than allowing ABA read',async()=>{
 const x=fixture();try{
  const summary=x.h.importDocument(x.source);
  let ready!:()=>void,resume!:()=>void;
  const entered=new Promise<void>(r=>{ready=r}),hold=new Promise<void>(r=>{resume=r});
  const reading=readImportedDocument(x.dir,async()=>{ready();await hold});
  await Promise.race([entered,reading.then(()=>{throw Error('read did not hit observation barrier')})]);
  const previous=JSON.parse(readFileSync(join(x.dir,'documents','current.json'),'utf8')).selection;
  x.h.forgetDocument();const replacement=x.h.importDocument(x.source);assert.deepEqual(replacement,summary);
  const current=JSON.parse(readFileSync(join(x.dir,'documents','current.json'),'utf8')).selection;assert.notEqual(previous,current);
  resume();await assert.rejects(reading,/selection changed during read/);
  assert.equal((await readImportedDocument(x.dir)).sha256,summary.sha256);
 }finally{cleanup(x)}
});
test('owner configuration revision change while reference provider is returning data blocks delivery',async()=>{
 const x=fixture();try{
  x.h.importDocument(x.source);activate(x.h,{capabilities:['document.read']});x.h.close();
  x.h=new Host(x.dir,(phase,name)=>{if(phase==='observe'&&name==='read_selected_document')activate(x.h,{capabilities:[]})});
  await assert.rejects(x.h.read('document.read',{}),/authority changed during read/);assert.equal(available(x.h),false);
 }finally{cleanup(x)}
});
test('owner forget during asynchronous provider cleanup rejects buffered observation',async()=>{
 const x=fixture();try{
  x.h.importDocument(x.source);let observationBuffered=false,cleanupRan=false;
  await assert.rejects(readImportedDocument(x.dir,()=>{observationBuffered=true},async()=>{
   assert.equal(observationBuffered,true);await Promise.resolve();
   assert.equal(x.h.forgetDocument().forgotten,true);cleanupRan=true;
  }),/selection changed during read/);
  assert.equal(cleanupRan,true);assert.equal(managed(x.dir).length,0);
  assert.equal(readFileSync(x.source,'utf8'),'Original selected bytes\n');
 }finally{cleanup(x)}
});
