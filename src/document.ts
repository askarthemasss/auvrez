import {constants,openSync,closeSync,fstatSync,readSync,lstatSync,mkdirSync,writeFileSync,renameSync,unlinkSync,readFileSync,fsyncSync,realpathSync,readdirSync} from 'node:fs';
import {join,resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fixtureDir} from './fixture.ts';
export const maxDocumentBytes=32768;
const providerVersion='2.6.0',require=createRequire(import.meta.url);
type Snapshot={version:1;sha256:string;bytes:number};
type StoredSnapshot=Snapshot|{version:2;sha256:string;bytes:number;selection:string};
const selectionPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function syncDirectory(path:string){const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY);try{fsyncSync(fd)}finally{closeSync(fd)}}
function durableExclusive(path:string,data:Buffer|string){const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,data);fsyncSync(fd)}finally{closeSync(fd)}}
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const stringSchema=(x:unknown)=>x!==null&&typeof x==='object'&&Object.hasOwn(x,'type')&&(x as {type:unknown}).type==='string';
function boundedRegular(path:string,max:number):Buffer{
 let fd:number|undefined;
 try{
  fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const s=fstatSync(fd);if(!s.isFile()||s.nlink!==1||s.size>max)throw Error('not a bounded ordinary file');
  const bytes=Buffer.alloc(max+1);let n=0;
  while(n<bytes.length){const r=readSync(fd,bytes,n,bytes.length-n,null);if(!r)break;n+=r}
  if(n>max)throw Error('document byte limit exceeded');return bytes.subarray(0,n);
 }catch{throw Error('document must be an ordinary, unlinked file within the byte limit')}
 finally{if(fd!==undefined)closeSync(fd)}
}
function findRoot(dir:string,create=false){
 const fixture=fixtureDir(dir),path=join(fixture,'documents');
 if(create){try{mkdirSync(path,{mode:0o700});syncDirectory(fixture)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}}
 try{const s=lstatSync(path);if(!s.isDirectory()||s.isSymbolicLink())throw Error('invalid document snapshot directory');return path}
 catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}
}
function root(dir:string,create=false){const path=findRoot(dir,create);if(path===null)throw Error('no valid document snapshot directory');return path}
export function documentAvailable(dir:string){try{const path=root(dir),m=metadata(path),s=lstatSync(join(path,m.sha256+'.txt'));return s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size===m.bytes}catch{return false}}
function metadata(path:string):StoredSnapshot{
 let value:unknown;
 try{value=JSON.parse(boundedRegular(join(path,'current.json'),1024).toString('utf8'))}catch{throw Error('no valid owner-selected document')}
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid document metadata');
 const m=value as Record<string,unknown>;
 const v1=m.version===1&&Object.keys(m).length===3;
 const v2=m.version===2&&Object.keys(m).length===4&&typeof m.selection==='string'&&selectionPattern.test(m.selection);
 if((!v1&&!v2)||typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/.test(m.sha256)||!Number.isSafeInteger(m.bytes)||Number(m.bytes)<0||Number(m.bytes)>maxDocumentBytes)throw Error('invalid document metadata');
 return m as StoredSnapshot;
}
function verifySnapshot(path:string,m:StoredSnapshot){const actual=boundedRegular(join(path,m.sha256+'.txt'),maxDocumentBytes);if(actual.length!==m.bytes||digest(actual)!==m.sha256)throw Error('document snapshot integrity mismatch');return actual}
export function importDocument(dir:string,source:string):Snapshot{
 // The owner alone selects a path. No source path or document contents are persisted in control metadata.
 const bytes=boundedRegular(resolve(source),maxDocumentBytes),text=bytes.toString('utf8');
 if(!Buffer.from(text,'utf8').equals(bytes)||text.includes('\u0000'))throw Error('document must contain valid UTF-8 text without NUL bytes');
 // Never select a managed copy as the owner's original; forget must not delete a selected source.
 const managed=join(fixtureDir(dir),'documents'),sourceReal=realpathSync(resolve(source)),rel=relative(managed,sourceReal);
 if(rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)))throw Error('cannot import a managed document snapshot as the source');
 const path=root(dir,true),m:Snapshot={version:1,sha256:digest(bytes),bytes:bytes.length};
 const selected:StoredSnapshot={version:2,sha256:m.sha256,bytes:m.bytes,selection:randomUUID()};
 const target=join(path,m.sha256+'.txt');
 try{durableExclusive(target,bytes);syncDirectory(path)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;verifySnapshot(path,m)}
 // A content-addressed snapshot exists before the atomic pointer replacement.
 const tmp=join(path,'.current-'+randomUUID()+'.tmp');
 try{durableExclusive(tmp,JSON.stringify(selected));renameSync(tmp,join(path,'current.json'));syncDirectory(path)}
 finally{try{unlinkSync(tmp)}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}}
 return m;
}
export function forgetDocument(dir:string,afterInvalidation?:()=>void){
 const path=findRoot(dir);if(path===null)return {forgotten:false,removedSnapshots:0,removedTemporary:0};
 let pointerRemoved=false,removedSnapshots=0,removedTemporary=0;
 // Unlink the fixed publication pointer first and sync its directory. A killed worker cannot restore selection.
 // Unlink does not follow a symbolic link or mutate its target. Never recursively delete directories.
 try{unlinkSync(join(path,'current.json'));pointerRemoved=true}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
 syncDirectory(path);
 afterInvalidation?.(); // trusted test seam; no agent or CLI exposure
 for(const name of readdirSync(path)){
  const snapshot=/^[a-f0-9]{64}\.txt$/.test(name),temporary=/^\.current-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.tmp$/.test(name);
  if(!snapshot&&!temporary)continue;
  const p=join(path,name),st=lstatSync(p);
  if(!st.isFile()&&!st.isSymbolicLink())throw Error('document selection forgotten; managed cleanup incomplete');
  // Remove only the local directory entry, even for a tampered link; never open it, follow it or recurse.
  unlinkSync(p);if(snapshot)removedSnapshots++;else removedTemporary++;
 }
 syncDirectory(path);
 return {forgotten:pointerRemoved||removedSnapshots>0||removedTemporary>0,removedSnapshots,removedTemporary};
}
export async function readImportedDocument(dir:string,afterObservation?:()=>void|Promise<void>,duringCleanup?:()=>void|Promise<void>){
 const path=root(dir),m=metadata(path);verifySnapshot(path,m);
 // Use the exact installed reference package. The caller cannot choose executable, directory or path.
 const packagePath=require.resolve('@modelcontextprotocol/server-filesystem/package.json');
 const pkg=JSON.parse(readFileSync(packagePath,'utf8'));
 if(pkg.version!==providerVersion||pkg.bin?.['mcp-server-filesystem']!=='dist/index.js')throw Error('reference Filesystem MCP version mismatch');
 const transport=new StdioClientTransport({command:process.execPath,args:[join(dirname(packagePath),'dist/index.js'),'--read-only','--confine-roots',path],env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:fixtureDir(dir)},stderr:'ignore'});
 const client=new Client({name:'auvrez-document-reader',version:'0.1.0'});
 let observation:{content:string;sha256:string;bytes:number;provider:string}|undefined;
 try{
  await client.connect(transport,{timeout:60000});
  const {tools}=await client.listTools(undefined,{timeout:60000});
  const t=tools.find(x=>x.name==='read_text_file');
  if(!t||!tools.every(x=>x.annotations?.readOnlyHint===true)||!stringSchema(t.inputSchema.properties?.path)||!stringSchema(t.outputSchema?.properties?.content))throw Error('reference Filesystem MCP read-only surface mismatch');
  // The reference server is explicitly read-only and confined to this snapshot directory.
  // Never expose its other tools, mutable roots, or an agent-chosen file path.
  const result=await client.callTool({name:'read_text_file',arguments:{path:join(path,m.sha256+'.txt')}},undefined,{timeout:60000});
  const data=result.structuredContent as {content?:unknown}|undefined;
  if(result.isError||!data||Object.keys(data).length!==1||typeof data.content!=='string')throw Error('document provider result unavailable');
  const bytes=Buffer.from(data.content,'utf8');
  if(bytes.length!==m.bytes||digest(bytes)!==m.sha256)throw Error('document provider result integrity mismatch');
  observation={content:data.content,sha256:m.sha256,bytes:m.bytes,provider:'reference-filesystem-'+providerVersion};
  await afterObservation?.(); // trusted test seam, never exposed to the agent
 }finally{
  // Close transport before the final generation check. Even provider cleanup can await while the owner forgets.
  try{await duringCleanup?.()}finally{await client.close().catch(()=>{})}
 }
 if(!observation)throw Error('document provider result unavailable');
 let current:StoredSnapshot;try{current=metadata(path)}catch{throw Error('document selection changed during read')}
 if(current.version!==m.version||current.sha256!==m.sha256||current.bytes!==m.bytes||(m.version===2&&(current.version!==2||current.selection!==m.selection)))throw Error('document selection changed during read');
 // No asynchronous cleanup follows this check.
 return observation;
}
