// Restricted agent-facing MCP. The owner CLI is separate; no raw provider or approve/dispatch tool.
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {Host} from './host.ts';
const i=process.argv.indexOf('--dir');if(i<0||!process.argv[i+1])throw Error('explicit initialized fixture --dir required');
const h=new Host(process.argv[i+1]),a=h.agent(),server=new McpServer({name:'auvrez-local',version:'0.1.0'});
const id=z.string().min(1).max(120),args=z.record(z.string(),z.unknown());
const safe=async(fn:()=>unknown)=>{try{return {content:[{type:'text' as const,text:JSON.stringify(await fn())}]}}catch(e){return {isError:true,content:[{type:'text' as const,text:e instanceof Error?e.message:'operation denied'}]}}};
server.registerTool('list_capabilities',{description:'List enabled vetted local capabilities and permission classes.'},()=>safe(a.capabilities));
server.registerTool('read_capability',{description:'Read an enabled scoped fixture. No write route.',inputSchema:{capability:id,args}},v=>safe(()=>a.read(v.capability,v.args)));
server.registerTool('request_capability',{description:'Request exact owner approval for a scoped local effect; does not dispatch.',inputSchema:{capability:id,args,grant:id}},v=>safe(()=>a.request(v.capability,v.args,v.grant)));
server.registerTool('get_receipt',{description:'Inspect a local capability request and honest outcome.',inputSchema:{id}},v=>safe(()=>a.status(v.id)));
server.registerTool('inspect_responsibilities',{description:'Inspect durable local configuration and responsibilities.'},()=>safe(a.inspect));
server.registerTool('propose_settings_change',{description:'Inert settings proposal; owner must separately activate.',inputSchema:{patch:args}},v=>safe(()=>({id:a.propose(v.patch)})));
server.registerTool('preview_settings_change',{description:'Inspect exact proposal impact.',inputSchema:{id}},v=>safe(()=>a.preview(v.id)));
server.registerTool('queue_wake',{description:'Deduplicated local wake request; does not execute actions.',inputSchema:{goal:id,event:id}},v=>safe(()=>({queued:a.enqueue(v.goal,v.event)})));
await server.connect(new StdioServerTransport());
process.on('SIGTERM',()=>{h.close();process.exit(0)});
