// Bundled trusted MCP fixture providers. No user-supplied paths, endpoints, commands or secrets.
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixtureDir,git,tickets} from './fixture.ts';
import {providers,validate,type ProviderKey} from './registry.ts';
const p=process.argv[2] as ProviderKey;if(p==='document'||!Object.hasOwn(providers,p)||!process.argv[3])throw Error('explicit trusted fixture provider and directory required');
const dir=fixtureDir(process.argv[3]),def=providers[p];
const server=new Server({name:def.id,version:'1.0.0'},{capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:structuredClone(def.tools) as any}));
server.setRequestHandler(CallToolRequestSchema,async({params:{name,arguments:args}})=>{
 try{
  const t=def.tools.find(t=>t.name===name);if(!t)throw Error('tool not in provider');
  validate(t.inputSchema,args??{});const a=(args??{}) as Record<string,string>;let result:Record<string,unknown>;
  if(p==='research'&&name==='read_document'){result={content:readFileSync(join(dir,'research.txt'),'utf8')}}
  else if(p==='support'){const db=tickets(dir);try{
   if(name==='read_ticket')result=(db.prepare('SELECT * FROM tickets WHERE id=?').get(a.id)??{id:'',title:'',body:''}) as Record<string,unknown>;
   else {db.prepare('INSERT INTO dispatches(requested) VALUES(?)').run(a.id);db.prepare('INSERT INTO tickets VALUES(?,?,?)').run(a.id,a.title,a.body);result={id:a.id}}
  }finally{db.close()}}
  else if(p==='git'){
   if(name==='read_branch'){
    const ref='refs/heads/'+a.name;let missing=false;
    // Git's documented --exists exit 2 means absent; any lookup/transport/command failure is not absence.
    // Require Git 2.46+; older Git fails closed rather than guessing.
    try{git(dir,'show-ref','--exists',ref)}catch(e){if((e as {status?:unknown}).status===2)missing=true;else throw e}
    result=missing?{name:'',base:''}:{name:a.name,base:git(dir,'show-ref','--verify','--hash',ref)};
   }
   else {git(dir,'branch','--',a.name,a.base);result={name:a.name}}
  }else throw Error('unavailable');
  validate(t.outputSchema!,result);return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
 }catch{return {isError:true,content:[{type:'text',text:'fixture operation failed'}]}}
});
await server.connect(new StdioServerTransport());
